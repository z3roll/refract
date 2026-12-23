// 有的出版社（ACM、Wiley、IEEE 等）只让自己的网页取 PDF，插件的阅读页直接下载会被拒绝。
// 这时在用户已经打开的那个网页里取：先用浏览器已经加载好、存在缓存里的那一份，不再连网站；没有才下载，和用户自己点“下载”一样。
// 取到后存一份给阅读页用。
// 用户自己打不开的论文，这里同样取不到。
const NAME = 'pdf';
const KEEP = 20; // 只留最近的这么多份
const keyOf = (url) => `https://pdf.invalid/?u=${encodeURIComponent(url)}`;

/** 在标签页里依次试 urls，返回取到的 PDF（Blob），都不行就返回 null */
export async function fetchInTab(tabId, urls) {
  const name = `pt-file:${crypto.randomUUID()}`;
  const parts = [];
  const listen = (port) => port.name === name && port.sender.tab?.id === tabId && port.onMessage.addListener((m) => parts.push(m));
  chrome.runtime.onConnect.addListener(listen);
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId },
      args: [urls, name],
      func: async (list, portName) => {
        // 缓存过期了也用：过期后再问网站，常常会被当成机器人拦下。缓存里的不完整才重新下载
        const get = async (url, cache) => {
          const res = await fetch(url, { credentials: 'include', cache });
          const blob = res.ok ? await res.blob() : null;
          if (!blob || !(await blob.slice(0, 1024).text()).includes('%PDF-')) return { ok: res.ok, blob: null };
          return { ok: true, blob, whole: (await blob.slice(-2048).text()).includes('%%EOF') };
        };
        for (const url of list) {
          try {
            let got = await get(url, 'force-cache');
            if (got.ok && !got.whole) {
              const again = await get(url, 'reload').catch(() => null);
              if (again?.blob) got = again;
            }
            const { blob } = got;
            if (!blob) continue;
            const port = chrome.runtime.connect({ name: portName });
            const SIZE = 3 * 1024 * 1024; // 消息只能传文字，分段编码
            let n = 0;
            for (let at = 0; at < blob.size; at += SIZE, n++) {
              port.postMessage(await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(blob.slice(at, at + SIZE));
              }));
            }
            return n;
          } catch {
            // 换下一个地址
          }
        }
        return 0;
      },
    });
    const total = r?.result || 0;
    for (let i = 0; i < 100 && parts.length < total; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    if (!total || parts.length < total) return null;
    return new Blob(await Promise.all(parts.map((p) => fetch(`data:application/pdf;base64,${p}`).then((x) => x.blob()))), { type: 'application/pdf' });
  } catch {
    return null; // 不让运行脚本的页面
  } finally {
    chrome.runtime.onConnect.removeListener(listen);
  }
}

/** 插件自己能不能直接下载 */
export async function reachable(url) {
  try {
    // 不进缓存：有的网站会让浏览器把这一小段当成整个文件存下，之后下载到的就是残缺的
    const res = await fetch(url, { credentials: 'include', cache: 'no-store', headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return false;
    const reader = res.body.getReader();
    const { value } = await reader.read();
    reader.cancel().catch(() => {});
    return Boolean(value) && new TextDecoder('latin1').decode(value.subarray(0, 1024)).includes('%PDF-');
  } catch {
    return false;
  }
}

export async function saveFile(url, blob) {
  const cache = await caches.open(NAME);
  await cache.delete(keyOf(url));
  await cache.put(keyOf(url), new Response(blob, { headers: { 'x-size': String(blob.size) } }));
  const keys = await cache.keys(); // 先放进去的在前
  await Promise.all(keys.slice(0, Math.max(0, keys.length - KEEP)).map((k) => cache.delete(k)));
}
export const readFile = async (url) => (await (await caches.open(NAME)).match(keyOf(url)))?.arrayBuffer();
export async function filesSize() {
  const cache = await caches.open(NAME);
  const all = await Promise.all((await cache.keys()).map((k) => cache.match(k)));
  return all.reduce((n, r) => n + Number(r?.headers.get('x-size') || 0), 0);
}
export const removeFiles = async (urls) => {
  const cache = await caches.open(NAME);
  await Promise.all(urls.map((u) => cache.delete(keyOf(u))));
};
export const removeAllFiles = () => caches.delete(NAME);
