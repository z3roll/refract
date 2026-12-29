// 在浏览器里把插件用到的接口逐个试一遍，结果发给 collect.py（scripts/safari-test.sh 会启动它）。
// 只在测试用的构建里有这一页，不随插件发布。
// 状态：pass 通过；fail 插件依赖它但不能用；warn 不能用但只影响外观；info 只是记录下来看。
const STAMP = '__STAMP__'; // 测试脚本每次构建时换成当时的时间，用来看出浏览器是不是还在用旧的文件
const COLLECTOR = 'http://127.0.0.1:8765/report';
const PAGE = 'https://example.com/';
const PDF = 'https://arxiv.org/pdf/1706.03762';
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const show = (v) => (typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v));
const results = [];
const ctx = {};

async function test(group, name, fn, { nice = false, info = false, ms = 10000 } = {}) {
  const t0 = performance.now();
  let status = 'pass';
  let detail = '';
  try {
    detail = show(await Promise.race([fn(), sleep(ms).then(() => {
      throw new Error(`${ms / 1000} 秒没有结果`);
    })]));
    if (info) status = 'info';
  } catch (e) {
    status = info ? 'info' : nice ? 'warn' : 'fail';
    detail = `${e?.name || 'Error'}: ${e?.message || e}`;
  }
  const r = { group, name, status, detail: detail.slice(0, 600), ms: Math.round(performance.now() - t0) };
  results.push(r);
  const row = $('rows').insertRow();
  row.className = status;
  for (const text of [status, group, name, r.detail]) row.insertCell().textContent = text;
}

const must = (ok, message) => {
  if (!ok) throw new Error(message);
};

// 一页只有一行字的 PDF
function tinyPdf() {
  const stream = 'BT /F1 24 Tf 40 60 Td (Hello Refract) Tj ET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => {
    const n = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return n;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

async function whenLoaded(tabId) {
  for (let i = 0; i < 60; i++) {
    await sleep(300);
    if ((await chrome.tabs.get(tabId)).status === 'complete') return;
  }
  throw new Error('页面一直没有加载完');
}

// content/html.css 生效了没有：顶部让出 44px，插件自己的面板固定在最上层
const styled = (tabId) => inTab(tabId, () => {
  const root = document.documentElement;
  root.setAttribute('data-pt-bar', '');
  const panel = root.appendChild(document.createElement('paper-translator-panel'));
  const out = { marginTop: getComputedStyle(root).marginTop, position: getComputedStyle(panel).position, zIndex: getComputedStyle(panel).zIndex, mark: globalThis.__selftest || '' };
  panel.remove();
  root.removeAttribute('data-pt-bar');
  return out;
});
const styledOk = (r) => r?.marginTop === '44px' && r.position === 'fixed';

const inTab = async (tabId, func, args = []) => (await chrome.scripting.executeScript({ target: { tabId }, func, args }))[0]?.result;

// 插件代码里用到的所有 chrome.* 接口
const APIS = ['action.onClicked', 'action.setBadgeText', 'action.setTitle', 'contextMenus.create', 'contextMenus.onClicked', 'contextMenus.removeAll', 'i18n.getUILanguage',
  'runtime.connect', 'runtime.connectNative', 'runtime.getManifest', 'runtime.getURL', 'runtime.id', 'runtime.onConnect', 'runtime.onInstalled', 'runtime.onMessage',
  'runtime.onStartup', 'runtime.openOptionsPage', 'runtime.reload', 'runtime.sendMessage', 'scripting.executeScript', 'scripting.insertCSS', 'storage.local.onChanged',
  'storage.onChanged', 'storage.session.onChanged', 'storage.session.get', 'tabs.create', 'tabs.duplicate', 'tabs.get', 'tabs.remove', 'tabs.sendMessage', 'tabs.update', 'windows.update'];

const CSS_RULES = ['background: color-mix(in srgb, red 15%, blue)', 'selector(:has(a))', 'container-type: inline-size', 'field-sizing: content', 'text-wrap: pretty', '(user-select: none) or (-webkit-user-select: none)',
  'scrollbar-gutter: stable', 'accent-color: red', 'overscroll-behavior: contain'];

async function run() {
  results.length = 0;
  $('rows').textContent = '';
  $('sent').textContent = '';
  $('sum').textContent = '正在运行，会自动开关几个标签页，请等它跑完';

  // ---------- 环境 ----------
  await test('环境', '浏览器', () => navigator.userAgent, { info: true });
  await test('环境', '插件页面的协议', () => location.protocol, { info: true });
  await test('环境', '命名空间', () => `chrome: ${typeof globalThis.chrome}, browser: ${typeof globalThis.browser}`, { info: true });
  // Safari 里即使已经允许所有网站，这里也可能说没有；真没有权限时，后面“标签页”那一组会超时
  await test('环境', '全部网站的权限（permissions.contains）', () => chrome.permissions.contains({ origins: ['<all_urls>'] }), { info: true });

  // 临时扩展每次重新加载，存的设置都会清空。测试脚本把 .local/settings.json 放在这一页旁边，这里替用户填回去
  await test('环境', '填回测试用的设置', async () => {
    const res = await fetch('settings.json').catch(() => null);
    const saved = res?.ok ? await res.json() : null;
    if (!saved?.apiKey && !saved?.model) return '没有 .local/settings.json，或者里面还没填';
    const { saveSettings } = await import('../lib/settings.js');
    const s = await saveSettings(saved);
    return `provider ${s.provider}，${s.baseUrl}，model ${s.model}`;
  }, { info: true });

  // ---------- 接口在不在 ----------
  for (const path of APIS) {
    await test('接口', `chrome.${path}`, () => {
      const v = path.split('.').reduce((o, k) => o?.[k], chrome);
      must(v !== undefined && v !== null, '没有这个接口');
      return typeof v;
    });
  }

  // ---------- 存储 ----------
  await test('存储', 'storage.local 读写', async () => {
    await chrome.storage.local.set({ 'selftest:a': { n: 1 } });
    const got = (await chrome.storage.local.get('selftest:a'))['selftest:a'];
    await chrome.storage.local.remove('selftest:a');
    must(got?.n === 1, `读到的是 ${show(got)}`);
  });
  await test('存储', 'storage.session 读写', async () => {
    await chrome.storage.session.set({ 'selftest:b': 2 });
    const got = (await chrome.storage.session.get('selftest:b'))['selftest:b'];
    await chrome.storage.session.remove('selftest:b');
    must(got === 2, `读到的是 ${show(got)}`);
  });
  await test('存储', 'storage.local.onChanged 收到变化', async () => {
    const seen = new Promise((resolve) => chrome.storage.local.onChanged.addListener(function on(c) {
      if (!c['selftest:c']) return;
      chrome.storage.local.onChanged.removeListener(on);
      resolve();
    }));
    await chrome.storage.local.set({ 'selftest:c': Date.now() });
    await seen;
    await chrome.storage.local.remove('selftest:c');
  });
  await test('存储', 'Cache API（存出版社的 PDF）', async () => {
    const { saveFile, readFile, filesSize, removeFiles } = await import('../lib/files.js');
    const url = 'https://selftest.invalid/a.pdf';
    await saveFile(url, new Blob([tinyPdf()], { type: 'application/pdf' }));
    const back = await readFile(url);
    const size = await filesSize();
    await removeFiles([url]);
    must(back?.byteLength > 100, '存进去的文件读不出来');
    return `${back.byteLength} 字节，一共 ${size}`;
  });
  await test('存储', 'localStorage', () => {
    localStorage.setItem('selftest', '1');
    localStorage.removeItem('selftest');
  });

  // ---------- 后台 ----------
  await test('后台', '后台有回应（api: config）', async () => {
    const r = await chrome.runtime.sendMessage({ api: 'config' });
    must(r?.ok, `回的是 ${show(r)}`);
    return `build ${r.value.build}，provider ${r.value.provider || '未选'}，stale ${r.value.stale}`;
  });
  // 这两个 Safari 没有，插件里都有替代的做法（见下一条，和 background.js 里的 ?.），只记录
  await test('接口', 'chrome.runtime.getContexts、storage.local.setAccessLevel', () => `${typeof chrome.runtime.getContexts}、${typeof chrome.storage.local.setAccessLevel}`, { info: true });
  await test('后台', 'tabs.query 找到本页（getContexts 的替代）', async () => {
    const list = (await chrome.tabs.query({})).filter((t) => t.url?.startsWith(chrome.runtime.getURL('')));
    must(list.length >= 1, '查不到插件自己页面的网址');
    return `${list.length} 个插件页面`;
  });
  await test('后台', '界面语言', () => {
    must(typeof T === 'function', '没有 T');
    // i18n.js 只在认出“这是插件自己的页面”时才加上 T.use
    must(typeof T.use === 'function', `没有认出这是插件自己的页面（协议是 ${location.protocol}）`);
    return `${T.locale()}，浏览器是 ${chrome.i18n.getUILanguage()}`;
  });
  await test('后台', '工具栏图标的右键菜单', async () => {
    const error = await new Promise((resolve) => chrome.contextMenus.create({ id: 'selftest', title: 'selftest', contexts: ['action'] }, () => resolve(chrome.runtime.lastError?.message)));
    await chrome.contextMenus.remove('selftest').catch(() => {});
    must(!error, error);
  });
  await test('后台', '图标上的标记和提示', async () => {
    const me = await chrome.tabs.getCurrent();
    await chrome.action.setBadgeText({ tabId: me.id, text: '…' });
    await chrome.action.setBadgeText({ tabId: me.id, text: '' });
    await chrome.action.setTitle({ title: chrome.runtime.getManifest().name });
  });
  await test('后台', '一直运行的连接程序（host.py --serve）', async () => {
    const { localStatus } = await import('../lib/local.js');
    const s = await localStatus('claude');
    return `连接程序 ${s.version}，claude ${s.installed ? '已安装' : '没有安装'}，${s.loggedIn ? '已登录' : '没有登录'}`;
  }, { ms: 30000 });

  // ---------- 标签页 ----------
  const me = await chrome.tabs.getCurrent().catch(() => null);
  await test('标签页', 'tabs.create（带 index 和 openerTabId）', async () => {
    ctx.tab = await chrome.tabs.create({ url: PAGE, index: me.index + 1, openerTabId: me.id, active: false });
    await whenLoaded(ctx.tab.id);
  }, { ms: 25000 });
  if (!ctx.tab) {
    await test('标签页', 'tabs.create（不带 openerTabId）', async () => {
      ctx.tab = await chrome.tabs.create({ url: PAGE, active: false });
      await whenLoaded(ctx.tab.id);
    }, { ms: 25000 });
  }
  const tab = () => {
    must(ctx.tab, '前面没能打开标签页');
    return ctx.tab.id;
  };
  await test('标签页', 'executeScript 运行函数', async () => {
    const r = await inTab(tab(), () => ({ type: document.contentType, title: document.title }));
    must(r?.type === 'text/html', `回的是 ${show(r)}`);
    return r;
  });
  await test('标签页', 'executeScript 注入文件，下一次还在', async () => {
    await chrome.scripting.executeScript({ target: { tabId: tab() }, files: ['lib/build.js', 'lib/i18n.js'] });
    const r = await inTab(tab(), () => `${globalThis.PT_BUILD} ${typeof globalThis.T}`);
    must(r === `${chrome.runtime.getManifest().version} function`, `回的是 ${show(r)}`);
  });
  await test('标签页', 'insertCSS', () => chrome.scripting.insertCSS({ target: { tabId: tab() }, files: ['content/html.css'] }));
  await test('标签页', 'insertCSS 的样式真的生效', async () => {
    const r = await styled(tab());
    must(styledOk(r), `算出来的样式是 ${show(r)}`);
  });
  await test('标签页', '网页脚本读不到 storage.local（API key 在里面）', async () => {
    const r = await inTab(tab(), async () => {
      try {
        await chrome.storage.local.get('settings');
        return 'open';
      } catch (e) {
        return `closed: ${e.message}`;
      }
    });
    must(r?.startsWith('closed'), '网页里注入的脚本也能读 storage.local');
    return r;
  }, { nice: true });
  await test('标签页', '网页脚本连回插件（runtime.connect）', async () => {
    const name = `selftest:${crypto.randomUUID()}`;
    const got = new Promise((resolve) => chrome.runtime.onConnect.addListener(function on(port) {
      if (port.name !== name) return;
      chrome.runtime.onConnect.removeListener(on);
      port.onMessage.addListener((m) => resolve({ m, from: port.sender?.tab?.id }));
    }));
    await inTab(tab(), (n) => chrome.runtime.connect({ name: n }).postMessage('x'.repeat(3 * 1024 * 1024)), [name]);
    const r = await got;
    must(r.m.length === 3 * 1024 * 1024 && r.from === ctx.tab.id, `收到 ${r.m.length} 字，来自 ${r.from}`);
  });
  await test('标签页', 'tabs.sendMessage', async () => {
    await inTab(tab(), () => chrome.runtime.onMessage.addListener((m, s, reply) => m.type === 'selftest' && reply('got')));
    const r = await chrome.tabs.sendMessage(tab(), { type: 'selftest' });
    must(r === 'got', `回的是 ${show(r)}`);
  });
  await test('标签页', 'tabs.duplicate', async () => {
    const copy = await chrome.tabs.duplicate(tab());
    must(copy?.id, `回的是 ${show(copy)}`);
    await whenLoaded(copy.id);
    const url = (await chrome.tabs.get(copy.id)).url;
    await chrome.tabs.remove(copy.id);
    must(url === PAGE, `复制出来的网址是 ${url}`);
  }, { ms: 25000 });
  // 翻译网页时就是这样做的：复制标签页，等它加载完，放进样式和脚本。看过一会儿它们还在不在
  await test('标签页', '复制出来的标签页里，样式和脚本留得住', async () => {
    const copy = await chrome.tabs.duplicate(tab());
    try {
      const seen = [];
      for (let i = 0; i < 50; i++) {
        await sleep(400);
        const t = await chrome.tabs.get(copy.id);
        seen.push(`${t.status}:${t.url === PAGE ? 'ok' : t.url || '空'}`);
        if (t.status === 'complete') break;
      }
      await chrome.scripting.insertCSS({ target: { tabId: copy.id }, files: ['content/html.css'] });
      await inTab(copy.id, () => (globalThis.__selftest = 'kept'));
      const first = await styled(copy.id);
      await sleep(3000);
      const later = await styled(copy.id);
      const detail = `加载过程 ${[...new Set(seen)].join(' → ')}；刚放进去 ${show(first)}；3 秒后 ${show(later)}`;
      must(styledOk(first) && styledOk(later) && later.mark === 'kept', detail);
      return detail;
    } finally {
      await chrome.tabs.remove(copy.id).catch(() => {});
    }
  }, { ms: 40000 });
  await test('标签页', 'tabs.remove', async () => {
    await chrome.tabs.remove(tab());
    ctx.tab = null;
  });
  await test('标签页', '切回本页（tabs.update、windows.update）', async () => {
    await chrome.tabs.update(me.id, { active: true });
    await chrome.windows.update(me.windowId, { focused: true });
  });
  // 翻译网页时左边有文献库：网页要整体右移，文献库要盖在网页所有内容上面
  await test('标签页', '网页给左边的文献库让出位置（arXiv 摘要页）', async () => {
    const t = await chrome.tabs.create({ url: 'https://arxiv.org/abs/1706.03762', active: true });
    try {
      await whenLoaded(t.id);
      await chrome.scripting.insertCSS({ target: { tabId: t.id }, files: ['content/html.css'] });
      const r = await inTab(t.id, async () => {
        const frame = () => new Promise((done) => setTimeout(done, 300));
        const root = document.documentElement;
        const left = () => Math.round(document.body.getBoundingClientRect().left);
        const before = left();
        root.style.setProperty('--pt-library', '300px');
        root.setAttribute('data-pt-library', '');
        const lib = root.appendChild(document.createElement('paper-translator-library'));
        lib.style.cssText = 'left:0;top:0;width:300px;height:100vh;background:#123';
        await frame();
        const over = [];
        for (const top of [0, document.body.scrollHeight / 2, document.body.scrollHeight]) {
          scrollTo(0, top);
          await frame();
          for (let y = 15; y < innerHeight; y += 25) {
            const el = document.elementFromPoint(150, y);
            if (el !== lib) over.push(`${el?.tagName}.${el?.className} z=${el && getComputedStyle(el).zIndex}`.slice(0, 70));
          }
        }
        const cs = getComputedStyle(root);
        const out = {
          innerWidth, wide: matchMedia('(min-width: 900px)').matches, zoom: visualViewport?.scale, marginLeft: cs.marginLeft, overflowX: cs.overflowX,
          htmlLeft: Math.round(root.getBoundingClientRect().left), bodyLeft: `${before} → ${left()}`, bodyPosition: getComputedStyle(document.body).position,
          libPosition: getComputedStyle(lib).position, libZ: getComputedStyle(lib).zIndex, over: [...new Set(over)].slice(0, 6),
        };
        lib.remove();
        root.removeAttribute('data-pt-library');
        root.style.removeProperty('--pt-library');
        return out;
      });
      must(r.marginLeft === '300px' && r.htmlLeft === 300 && !r.over.length, show(r));
      return r;
    } finally {
      await chrome.tabs.remove(t.id).catch(() => {});
      await chrome.tabs.update(me.id, { active: true }).catch(() => {});
    }
  }, { ms: 40000 });
  await test('标签页', '浏览器直接打开的 PDF 能不能运行脚本', async () => {
    const t = await chrome.tabs.create({ url: PDF, active: false });
    try {
      await whenLoaded(t.id);
      const url = (await chrome.tabs.get(t.id)).url;
      const r = await inTab(t.id, () => document.contentType).catch((e) => `不能：${e.message}`);
      return `网址 ${url}，contentType ${show(r)}`;
    } finally {
      await chrome.tabs.remove(t.id).catch(() => {});
    }
  }, { info: true, ms: 30000 });

  // ---------- 网络 ----------
  await test('网络', '直接下载 PDF（lib/files.js 的 reachable）', async () => {
    const { reachable } = await import('../lib/files.js');
    must(await reachable(PDF), '取不到，或者开头不是 %PDF-');
  }, { ms: 15000 });

  // ---------- PDF ----------
  await test('PDF', 'pdf.js 读出文字并画出来', async () => {
    const pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
    const LIB = new URL('../vendor/pdfjs/', import.meta.url).href;
    pdfjs.GlobalWorkerOptions.workerSrc = `${LIB}pdf.worker.min.mjs`;
    const doc = await pdfjs.getDocument({
      data: tinyPdf(), fontExtraProperties: true, isEvalSupported: false,
      cMapUrl: `${LIB}cmaps/`, standardFontDataUrl: `${LIB}standard_fonts/`, wasmUrl: `${LIB}wasm/`, iccUrl: `${LIB}iccs/`,
    }).promise;
    const page = await doc.getPage(1);
    const text = (await page.getTextContent()).items.map((i) => i.str).join('');
    must(text === 'Hello Refract', `读到的文字是 ${show(text)}`);
    const viewport = page.getViewport({ scale: 1 });
    const canvas = Object.assign(document.createElement('canvas'), { width: viewport.width, height: viewport.height });
    await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 128 && data[i] < 128) dark++;
    must(dark > 50, `画出来只有 ${dark} 个深色的点`);
    return `pdf.js ${pdfjs.version}，${dark} 个深色的点`;
  }, { ms: 20000 });

  // ---------- 语言特性 ----------
  const js = (name, fn, o) => test('JS', name, fn, o);
  await js('AbortSignal.any / timeout', () => void AbortSignal.any([AbortSignal.timeout(1000), new AbortController().signal]));
  await js('CompressionStream deflate-raw（导出 zip）', async () => {
    const { zip } = await import('../lib/zip.js').catch(() => ({}));
    const out = await new Response(new Blob(['x'.repeat(1000)]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
    must(out.byteLength < 200, `压完还有 ${out.byteLength} 字节`);
    return typeof zip === 'function' ? 'lib/zip.js 也能加载' : '';
  });
  await js('TextDecoderStream', () => void new TextDecoderStream());
  await js('CSS.highlights', () => must(globalThis.CSS?.highlights && typeof Highlight === 'function', '没有'));
  await js('Array.at / findLast', () => must([1, 2].at(-1) === 2 && [1, 2].findLast((x) => x < 2) === 1, '结果不对'));
  await js('正则：向后查看、\\p{Lu}', () => must(new RegExp('(?<![\\d.])1 (paper)s\\b').test('1 papers') && /\p{Lu}/u.test('É'), '结果不对'));
  await js('navigator.clipboard.write', () => must(typeof navigator.clipboard?.write === 'function' && typeof ClipboardItem === 'function', '没有'));
  await js('<dialog>.showModal', () => must(typeof HTMLDialogElement?.prototype.showModal === 'function', '没有'));
  await js('crypto.subtle.digest、randomUUID', async () => {
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode('x'));
    crypto.randomUUID();
  });
  await js('后台用的模块都能加载', async () => {
    const bad = [];
    for (const n of ['settings', 'prompt', 'openai', 'cite', 'zotero', 'local', 'cache', 'library', 'cloud', 'venue', 'markdown', 'refsource', 'papers', 'authors', 'errors', 'spend', 'export', 'zip']) {
      await import(`../lib/${n}.js`).catch((e) => bad.push(`${n}: ${e.message}`));
    }
    must(!bad.length, bad.join('；'));
  }, { ms: 20000 });

  // ---------- 样式 ----------
  for (const rule of CSS_RULES) await test('CSS', rule, () => must(CSS.supports(rule), '不支持'), { nice: true });

  await finish();
}

async function finish() {
  const count = (s) => results.filter((r) => r.status === s).length;
  const report = {
    at: new Date().toISOString(),
    stamp: STAMP,
    ua: navigator.userAgent,
    protocol: location.protocol,
    version: chrome.runtime.getManifest().version,
    summary: { pass: count('pass'), fail: count('fail'), warn: count('warn'), info: count('info') },
    results,
  };
  ctx.report = JSON.stringify(report, null, 2);
  $('sum').textContent = `通过 ${count('pass')}，失败 ${count('fail')}，只影响外观 ${count('warn')}，记录 ${count('info')}`;
  try {
    // 用 text/plain，浏览器不会先发一次 OPTIONS
    const res = await fetch(COLLECTOR, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: ctx.report, signal: AbortSignal.timeout(4000) });
    $('sent').textContent = res.ok ? '报告已经发给测试脚本' : `测试脚本回了 ${res.status}，请点“下载报告”`;
  } catch (e) {
    $('sent').textContent = `没能发给测试脚本（${e.message}），请点“复制报告”或“下载报告”`;
  }
}

$('again').onclick = run;
$('copy').onclick = () => navigator.clipboard.writeText(ctx.report || '').then(() => ($('sent').textContent = '已复制'));
$('save').onclick = () => Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([ctx.report || ''], { type: 'application/json' })), download: 'report.json' }).click();
run();
