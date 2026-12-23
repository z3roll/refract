import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';
import { readFile, saveFile } from '../lib/files.js';

const PT = globalThis.PT;
const LIB = new URL('../vendor/pdfjs/', import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = `${LIB}pdf.worker.min.mjs`;

const $ = (id) => document.getElementById(id);
const main = $('pages');
// 地址里可能带有未转义的 & 和 #，所以整段取出来再解码。前面的 library、fresh 见 background.js 的 viewerUrl
const [, mode = '', file = ''] = location.search.match(/^\?(?:(library|fresh)=1&)?file=(.*)$/s) || [];
const source = decodeURIComponent(file);
const doi = source.match(/\/doi\/[a-z]+\/(10\.\d{4,9}\/[^\s?#]+)/)?.[1] || '';

let doc = null;
let scale = 1;
let fitScale = 1;
let autoFit = true;
let translatedView = true;
let config = null;
let job = null;
const pages = []; // { index, page, w, h, el, canvas, rendered, task }
const placed = new Map(); // 页码 → [{ seg, part, layout }]

// ---------- 打开文件 ----------

// page：有的网站只让它自己的网页取 PDF，请用户到那个网页再点一次图标
function fail(message, page = '') {
  const p = Object.assign(document.createElement('p'), { className: 'empty', textContent: message });
  if (page) p.append(document.createElement('br'), Object.assign(document.createElement('a'), { href: page, textContent: page === source ? T`回到原网页` : T`打开论文的网页` }), T`，看到论文后再点一次插件图标。`);
  if (source.startsWith('file:')) p.append(document.createElement('br'), Object.assign(document.createElement('button'), { type: 'button', textContent: T`去打开这个权限`, onclick: () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }) }));
  main.replaceChildren(p);
  $('status').textContent = '';
}

/** 下载时页面中间也写明在做什么，不留一片空白 */
function waiting(text) {
  const p = Object.assign(document.createElement('p'), { className: 'empty waiting', textContent: text });
  main.replaceChildren(p);
}

function readLocal(url) {
  // file:// 只能用 XHR 读取
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url);
    xhr.responseType = 'arraybuffer';
    xhr.onload = () => (xhr.response?.byteLength ? resolve(xhr.response) : reject(new Error(T`下载失败（${xhr.status}）`)));
    xhr.onerror = () => reject(new Error(T`读不到这个本地文件。打开“允许访问文件网址”以后，再刷新这一页。`));
    xhr.send();
  });
}

const STALL = 15000; // 这么久没有收到新的数据，就算停住了

const holds = (bytes, mark) => new TextDecoder('latin1').decode(bytes).includes(mark);

async function download(url) {
  const ctl = new AbortController();
  let timer;
  const alive = (ended) => {
    clearTimeout(timer);
    timer = setTimeout(() => ctl.abort(), ended ? 2000 : STALL);
  };
  const parts = [];
  let got = 0;
  const whole = () => new Blob(parts).arrayBuffer();
  try {
    alive();
    const res = await fetch(url, { credentials: 'include', signal: ctl.signal });
    if (!res.ok) throw Object.assign(new Error(T`下载失败（${res.status}）`), { told: true });
    const total = res.headers.get('content-encoding') ? 0 : Number(res.headers.get('content-length')) || 0;
    const reader = res.body.getReader();
    for (let checked = false; ;) {
      const { done, value } = await reader.read();
      if (value) {
        alive(holds(value.subarray(-1024), '%%EOF')); // 看到结尾标记后只再等两秒
        parts.push(value);
        got += value.length;
        $('status').textContent = total ? T`正在下载 ${Math.min(100, Math.round((got / total) * 100))}%` : T`正在下载 ${(got / 1048576).toFixed(1)} MB`;
      }
      if (!checked && (done || got >= 1024)) {
        checked = true;
        if (!holds(new Uint8Array(await new Blob(parts).slice(0, 1024).arrayBuffer()), '%PDF-')) throw Object.assign(new Error(T`这个地址返回的不是 PDF。`), { told: true });
      }
      if (done) return await whole();
    }
  } catch (e) {
    if (e.told) throw e;
    // 有的网站发完了也不断开连接：文件末尾已经收到，就当下载完了
    if (got && holds(new Uint8Array(await new Blob(parts).slice(-2048).arrayBuffer()), '%%EOF')) return whole();
    throw new Error(ctl.signal.aborted ? (got ? T`网站传到一半停住了。` : T`网站一直没有回应。`) : T`下载失败，请检查网络后刷新重试。`);
  } finally {
    clearTimeout(timer);
    ctl.abort();
  }
}

/**
 * 依次试：正开着这个 PDF 的标签页里已经加载好的那一份；直接下载；文献库里这篇别处有没有。
 * arXiv 谁都能下，直接下载还能看到进度。找到后存一份，下次直接打开
 */
async function fetchPdf() {
  if (!/^https?:/.test(source)) return readLocal(source);
  waiting(T`正在下载 PDF`);
  const fromTab = async () => ((await PT.api('pdfFromTab', { url: source }).catch(() => false)) ? readFile(source) : null);
  const open = /^https?:\/\/([\w-]+\.)?arxiv\.org\//.test(source);
  const ready = !open && await fromTab();
  if (ready) return ready;
  try {
    return await download(source);
  } catch (first) {
    waiting(`${first.message}${T`正在找别的来源`}`);
    $('status').textContent = '';
    const { urls, home } = await PT.api('otherPdfs', { url: source }).catch(() => ({ urls: [], home: '' }));
    for (const url of urls) {
      const data = await download(url).catch(() => null);
      if (!data) continue;
      await saveFile(source, new Blob([data], { type: 'application/pdf' })).catch(() => {});
      return data;
    }
    throw Object.assign(first, { page: home || source });
  }
}

async function open() {
  if (!/^(https?|file|ftp):/i.test(source)) return fail(T`没有指定 PDF 地址。请在 PDF 页面点插件图标打开。`);
  $('name').textContent = decodeURIComponent(source.split(/[?#]/)[0].split('/').pop() || source);
  let data;
  try {
    data = (await readFile(source)) || (await fetchPdf());
  } catch (e) {
    return fail(e.message, e.page);
  }
  if (!holds(new Uint8Array(data, 0, Math.min(1024, data.byteLength)), '%PDF-')) return fail(T`这个地址返回的不是 PDF。`, /^https?:/.test(source) ? source : '');
  $('status').textContent = T`正在打开`;
  const read = (bytes) => pdfjs.getDocument({
    data: bytes, fontExtraProperties: true, isEvalSupported: false,
    cMapUrl: `${LIB}cmaps/`, standardFontDataUrl: `${LIB}standard_fonts/`, wasmUrl: `${LIB}wasm/`, iccUrl: `${LIB}iccs/`,
  }).promise;
  try {
    doc = await read(data).catch(async (e) => {
      // 可能是浏览器缓存里的文件不完整：绕过缓存重新下载一次
      if (e.name === 'PasswordException' || !/^https?:/.test(source)) throw e;
      const res = await fetch(source, { cache: 'reload', credentials: 'include' }).catch(() => null);
      if (!res?.ok) throw e;
      return read(await res.arrayBuffer());
    });
  } catch (e) {
    return fail(e.name === 'PasswordException' ? T`这个 PDF 有密码保护，暂时打不开。` : T`PDF 打不开：${e.message}`);
  }
  main.replaceChildren();
  $('total').textContent = doc.numPages;
  config = await PT.api('config');
  PT.warnStale(config, $('update'));
  library = new PT.Library({ top: PT.BAR_HEIGHT, open: config.library, width: config.libraryWidth, url: source, onLayout: () => layout() });
  layout();
  await buildPages();
  await translate();
}

// ---------- 页面渲染 ----------

async function buildPages() {
  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const vp = page.getViewport({ scale: 1 });
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.index = i;
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    el.append(overlay);
    const p = { index: i, page, w: vp.width, h: vp.height, el, overlay, rendered: 0 };
    pages.push(p);
    main.append(el);
    if (i === 0) setScale(null);
    else size(p);
    seen.observe(el);
  }
}

function size(p) {
  p.el.style.width = `${p.w * scale}px`;
  p.el.style.height = `${p.h * scale}px`;
  p.el.style.setProperty('--total-scale-factor', scale);
  p.el.style.setProperty('--scale-round-x', '1px');
  p.el.style.setProperty('--scale-round-y', '1px');
}

const near = new Set();
const seen = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const p = pages[e.target.dataset.index];
    if (e.isIntersecting) {
      near.add(p);
      renderPage(p);
    } else {
      near.delete(p);
      release(p);
    }
  }
}, { root: main, rootMargin: '1200px 0px' });

function release(p) {
  p.task?.cancel();
  p.task = null;
  p.rendered = 0;
  p.text?.cancel();
  p.canvas?.remove();
  p.canvas = null;
  p.el.querySelectorAll('.textLayer, .links').forEach((n) => n.remove());
  p.overlay.replaceChildren();
}

const pixelRatio = (p) => {
  const want = Math.max(devicePixelRatio, 1.5);
  return Math.min(want, Math.sqrt(16e6 / (p.w * p.h)) / scale);
};

async function renderPage(p) {
  if (p.rendered === scale || p.pendingScale === scale) return;
  p.task?.cancel();
  p.pendingScale = scale;
  const at = scale;
  const ratio = pixelRatio(p);
  const viewport = p.page.getViewport({ scale: scale * ratio });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  p.task = p.page.render({ canvas, viewport });
  try {
    await p.task.promise;
  } catch (e) {
    if (e.name !== 'RenderingCancelledException') console.error(e);
    if (p.pendingScale === at) p.pendingScale = 0;
    return;
  }
  p.pendingScale = 0;
  if (at !== scale || !near.has(p)) return;
  p.canvas?.remove();
  p.canvas = canvas;
  p.unit = canvas.width / p.w; // 每 pt 对应多少画布像素
  p.rendered = at;
  p.el.prepend(canvas);
  paintPage(p);
  addTextLayer(p).then(() => addLinks(p));
}

async function addTextLayer(p) {
  p.text?.cancel();
  p.el.querySelector('.textLayer')?.remove();
  const container = document.createElement('div');
  container.className = 'textLayer';
  p.canvas.after(container);
  p.text = new pdfjs.TextLayer({ textContentSource: p.page.streamTextContent(), container, viewport: p.page.getViewport({ scale }) });
  await p.text.render().catch(() => {});
}

async function addLinks(p) {
  const at = p.canvas;
  p.annotations ??= await p.page.getAnnotations().catch(() => []);
  if (!at || p.canvas !== at) return;
  p.el.querySelector('.links')?.remove();
  const layer = document.createElement('div');
  layer.className = 'links';
  const vp = p.page.getViewport({ scale });
  const cites = textCites(p);
  // 上标之类从文字里认不出来的引用，用 PDF 自带的链接补上
  for (const c of p.linkedCites || []) {
    if (cites.some((k) => k.x0 < c.x1 && c.x0 < k.x1 && k.y0 < c.y1 && c.y0 < k.y1)) continue;
    cites.push(c);
  }
  for (const c of cites) {
    const a = citeLink(c.ids);
    Object.assign(a.style, { left: `${c.x0 * scale}px`, top: `${c.y0 * scale}px`, width: `${(c.x1 - c.x0) * scale}px`, height: `${(c.y1 - c.y0) * scale}px` });
    layer.append(a);
  }
  for (const n of textNames(p)) {
    // 正文里也可能提到作者的名字，只要标题和摘要之间的
    if (segments.some((s) => s.parts.some((q) => q.page === 0 && n.x1 > q.x0 && n.x0 < q.x1 && q.lines.some((l) => n.y1 > l.y - l.size && n.y0 < l.y)))) continue;
    const a = Object.assign(document.createElement('a'), { className: 'author', href: '#', title: T`看这位作者` });
    a.dataset.name = n.name;
    Object.assign(a.style, { left: `${n.x0 * scale}px`, top: `${n.y0 * scale}px`, width: `${(n.x1 - n.x0) * scale}px`, height: `${(n.y1 - n.y0) * scale}px` });
    layer.append(a);
  }
  for (const a of p.annotations) {
    if (a.subtype !== 'Link' || !(a.url || a.dest) || p.linkedCites?.some((c) => c.id === a.id)) continue;
    const [x0, y0] = vp.convertToViewportPoint(a.rect[0], a.rect[1]);
    const [x1, y1] = vp.convertToViewportPoint(a.rect[2], a.rect[3]);
    const link = document.createElement('a');
    Object.assign(link.style, { left: `${Math.min(x0, x1)}px`, top: `${Math.min(y0, y1)}px`, width: `${Math.abs(x1 - x0)}px`, height: `${Math.abs(y1 - y0)}px` });
    if (a.url) Object.assign(link, { href: a.url, target: '_blank', rel: 'noopener noreferrer' });
    else {
      link.href = '#';
      link.onclick = (e) => {
        e.preventDefault();
        goto(a.dest);
      };
    }
    layer.append(link);
  }
  p.overlay.before(layer);
  coverCites(p);
}

// 已经盖上译文的地方，不要再露出原文引用的底色
function coverCites(p) {
  const items = placed.get(p.index) || [];
  for (const a of p.el.querySelectorAll('.links a.cite')) {
    const x = (parseFloat(a.style.left) + parseFloat(a.style.width) / 2) / scale;
    const y = (parseFloat(a.style.top) + parseFloat(a.style.height) / 2) / scale;
    a.classList.toggle('covered', items.some(({ part }) => part.lines.some((l) => x > l.x0 - 2 && x < l.x1 + 2 && y > l.y - l.size * 1.1 && y < l.y + l.size * 0.4)));
  }
}

// PDF 内部跳转的目标 → { page, x, y }，单位 pt
async function locate(dest) {
  const target = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
  if (!target) return null;
  const index = typeof target[0] === 'object' ? await doc.getPageIndex(target[0]) : target[0];
  const [x, y] = target[1]?.name === 'XYZ' ? [target[2], target[3]] : target[1]?.name === 'FitH' ? [null, target[2]] : [null, null];
  const at = typeof y === 'number' ? pages[index].page.getViewport({ scale: 1 }).convertToViewportPoint(x || 0, y) : [0, 0];
  return { page: index, x: typeof x === 'number' ? at[0] : null, y: at[1] };
}

async function goto(dest) {
  const to = await locate(dest);
  if (to) main.scrollTo({ top: pages[to.page].el.offsetTop + to.y * scale - 20 });
}

// ---------- 引用 ----------

let refs = [];
let findCites = () => [];

function citeLink(ids) {
  const a = document.createElement('a');
  a.className = 'cite';
  a.href = '#';
  a.dataset.ref = ids.join(' ');
  return a;
}

// 目标落在某条参考文献上的内部链接就是引用
async function readLinkedCites() {
  const known = new Map();
  const refAt = async (dest) => {
    const key = JSON.stringify(dest);
    if (!known.has(key)) {
      const to = await locate(dest).catch(() => null);
      const near = to ? refs.filter((r) => r.page === to.page && Math.abs(r.y - to.y) < 14 && (to.x === null || Math.abs(r.x0 - to.x) < 90)) : [];
      known.set(key, near.sort((a, b) => Math.abs(a.y - to.y) - Math.abs(b.y - to.y))[0] || null);
    }
    return known.get(key);
  };
  await Promise.all(pages.map(async (p) => {
    p.annotations ??= await p.page.getAnnotations().catch(() => []);
    const vp = p.page.getViewport({ scale: 1 });
    p.linkedCites = [];
    for (const a of p.annotations) {
      const ref = a.subtype === 'Link' && a.dest ? await refAt(a.dest) : null;
      if (!ref) continue;
      const [ax, ay] = vp.convertToViewportPoint(a.rect[0], a.rect[1]);
      const [bx, by] = vp.convertToViewportPoint(a.rect[2], a.rect[3]);
      p.linkedCites.push({ id: a.id, ids: [ref.id], x0: Math.min(ax, bx), x1: Math.max(ax, bx), y0: Math.min(ay, by), y1: Math.max(ay, by) });
    }
  }));
}

// 把一批文字节点连成一串来找，返回每处命中落在哪些节点的哪一段
function citeRanges(nodes, find = findCites) {
  let text = '';
  const starts = [];
  let row = null;
  for (const { node, line } of nodes) {
    if (row !== null && line !== row) text += ' ';
    row = line;
    starts.push(text.length);
    text += node.data;
  }
  const out = [];
  for (const c of find(text)) {
    nodes.forEach(({ node }, i) => {
      const from = Math.max(0, c.start - starts[i]);
      const to = Math.min(node.length, c.end - starts[i]);
      if (to > from) out.push({ node, from, to, ids: c.ids, name: c.name });
    });
  }
  return out;
}

function textNodes(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out = [];
  while (walker.nextNode()) out.push(walker.currentNode);
  return out;
}

// 首页的作者名 → [{ x0, y0, x1, y1, name }]
let findNames = null;
let people = []; // 论文库给的作者名单
let front = 0; // 正文从第几页开始；USENIX 的第一页是封面，作者在封面和下一页都有
const textNames = (p) => (p.index <= front && findNames ? textHits(p, findNames) : []);
const textCites = (p) => (refs.length ? textHits(p, findCites) : []);

// 在原文文字层里找，返回每处命中的位置，单位 pt
function textHits(p, find) {
  const layer = p.el.querySelector('.textLayer');
  if (!layer) return [];
  const nodes = [];
  let line = 0;
  const walk = (n) => {
    if (n.nodeType === Node.TEXT_NODE) nodes.push({ node: n, line });
    else if (n.tagName === 'BR') line++;
    else n.childNodes.forEach(walk);
  };
  walk(layer);
  const origin = p.el.getBoundingClientRect();
  const out = [];
  const range = document.createRange();
  for (const { node, from, to, ids, name } of citeRanges(nodes, find)) {
    range.setStart(node, from);
    range.setEnd(node, to);
    for (const r of range.getClientRects()) {
      const box = { x0: (r.left - origin.left) / scale, x1: (r.right - origin.left) / scale, y0: (r.top - origin.top) / scale, y1: (r.bottom - origin.top) / scale, ids, name };
      // 参考文献列表自己的编号和年份不算引用
      if (refs.some((k) => k.page === p.index && box.y1 > k.y && box.y0 < k.bottom && box.x1 > k.x0 - 2 && box.x0 < k.x1 + 2)) continue;
      if (r.width > 1) out.push(box);
    }
  }
  return out;
}

// 译文里的引用包成链接
function linkCites(box) {
  if (!refs.length) return;
  box.normalize(); // 逐词排版留下的零碎文字节点先合并
  const nodes = [...box.querySelectorAll('.line')].flatMap((line, i) => textNodes(line).map((node) => ({ node, line: i })));
  for (const { node, from, to, ids } of citeRanges(nodes).reverse()) {
    const part = node.splitText(from);
    part.splitText(to - from);
    const a = citeLink(ids);
    part.replaceWith(a);
    a.append(part);
  }
}

// 上标引用在译文里是截图，看它原来的位置上有没有引用链接
function atomCites(atom) {
  const y = atom.y - atom.up;
  const hits = (pages[atom.page].linkedCites || []).filter((c) => {
    const cx = (c.x0 + c.x1) / 2;
    const cy = (c.y0 + c.y1) / 2;
    return cx > atom.x0 - 1 && cx < atom.x1 + 1 && cy > y - 2 && cy < atom.y + atom.down + 2;
  });
  return [...new Set(hits.flatMap((c) => c.ids))];
}

// ---------- 缩放和翻页 ----------

function setScale(next) {
  const first = pages[0];
  if (!first) return;
  fitScale = Math.min((main.clientWidth - 32) / first.w, 1.9);
  autoFit = next === null;
  const old = scale;
  scale = Math.min(5, Math.max(0.3, autoFit ? fitScale : next));
  $('zoom-fit').textContent = `${Math.round(scale * 100)}%`;
  if (scale === old && pages.length > 1) return;
  const top = main.scrollTop;
  pages.forEach(size);
  main.scrollTop = top * (scale / old);
  near.forEach(renderPage);
}
$('zoom-in').onclick = () => setScale(scale * 1.15);
$('zoom-out').onclick = () => setScale(scale / 1.15);
$('zoom-fit').onclick = () => setScale(null);
let resizeTimer;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    layout();
    if (autoFit) setScale(null);
  }, 120);
});

function currentPage() {
  const mid = main.scrollTop + main.clientHeight * 0.4;
  let index = 0;
  for (const p of pages) if (p.el.offsetTop <= mid) index = p.index;
  return index;
}
/** 按需翻译：现在看得到的页，加上后面紧接着有字的一页 */
function pagesNeeded() {
  const top = main.scrollTop;
  const on = new Set(pages.filter((p) => p.el.offsetTop < top + main.clientHeight - 40 && p.el.offsetTop + p.h * scale > top + 40).map((p) => p.index));
  const next = Math.min(...segments.flatMap((s) => s.parts.map((x) => x.page)).filter((n) => n > currentPage()));
  on.add(next);
  return (s) => s.parts.some((x) => on.has(x.page));
}
let nudging;
main.addEventListener('scroll', () => {
  nudging ??= setTimeout(() => {
    nudging = null;
    job?.nudge();
  }, 250);
  if (document.activeElement !== $('page')) $('page').value = currentPage() + 1;
}, { passive: true });
$('page').addEventListener('change', () => {
  const p = pages[Math.min(pages.length, Math.max(1, Number.parseInt($('page').value, 10) || 1)) - 1];
  main.scrollTo({ top: p.el.offsetTop - 12 });
  $('page').blur();
});

// ---------- 译文层 ----------

const cssColor = ([r, g, b]) => `rgb(${r} ${g} ${b})`;

// 从原页面取底色和文字颜色：底色是出现最多的颜色，文字色是离底色最远的颜色
function sampleColors(p, part) {
  const l = part.lines[0];
  const u = p.unit;
  const x = Math.max(0, Math.floor(l.x0 * u));
  const y = Math.max(0, Math.floor((l.y - 0.75 * l.size) * u));
  const w = Math.min(p.canvas.width - x, Math.ceil((l.x1 - l.x0) * u));
  const h = Math.min(p.canvas.height - y, Math.ceil(l.size * u));
  if (w < 1 || h < 1) return { bg: [255, 255, 255], fg: [0, 0, 0] };
  const { data } = p.canvas.getContext('2d').getImageData(x, y, w, h);
  const counts = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const k = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const rgb = (k) => [(k >> 16) & 255, (k >> 8) & 255, k & 255];
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  const bg = rgb(sorted[0][0]);
  // 文字笔画中心的颜色出现得足够多，边缘的过渡色和少量彩色链接不算
  const total = data.length / 4;
  let fg = null;
  let bestScore = 0;
  for (const [k, n] of sorted.slice(0, 40)) {
    const c = rgb(k);
    const dist = Math.hypot(c[0] - bg[0], c[1] - bg[1], c[2] - bg[2]);
    const score = dist * Math.sqrt(n / total);
    if (dist > 90 && score > bestScore) [fg, bestScore] = [c, score];
  }
  return { bg, fg: fg || (bg[0] + bg[1] + bg[2] > 380 ? [0, 0, 0] : [255, 255, 255]) };
}

// 跨页段落里的公式可能在另一页上，需要时临时渲染那一页
const spare = new Map();
async function canvasOf(index) {
  const p = pages[index];
  if (p.canvas) return { canvas: p.canvas, unit: p.unit };
  if (!spare.has(index)) {
    spare.set(index, (async () => {
      const unit = 2.5;
      const viewport = p.page.getViewport({ scale: unit });
      const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(viewport.width), height: Math.round(viewport.height) });
      await p.page.render({ canvas, viewport }).promise;
      return { canvas, unit };
    })());
    if (spare.size > 6) spare.delete(spare.keys().next().value);
  }
  return spare.get(index);
}

function atomNode(atom, fs, color) {
  const k = fs / atom.size;
  const node = document.createElement('canvas');
  const w = atom.x1 - atom.x0;
  const h = atom.up + atom.down;
  Object.assign(node.style, { width: `${w * k * scale}px`, height: `${h * k * scale}px`, verticalAlign: `${-atom.down * k * scale}px` });
  canvasOf(atom.page).then(({ canvas, unit }) => {
    node.width = Math.max(1, Math.round(w * unit));
    node.height = Math.max(1, Math.round(h * unit));
    const g = node.getContext('2d');
    g.beginPath();
    for (const c of atom.clips) g.rect((c.x0 - atom.x0) * unit, (c.y0 - atom.y + atom.up) * unit, (c.x1 - c.x0) * unit, (c.y1 - c.y0) * unit);
    g.clip();
    g.drawImage(canvas, atom.x0 * unit, (atom.y - atom.up) * unit, w * unit, h * unit, 0, 0, node.width, node.height);
  }).catch(() => {});
  node.style.background = color;
  const ids = atomCites(atom);
  if (!ids.length) return node;
  const a = citeLink(ids);
  a.append(node);
  return a;
}

const segOf = new WeakMap(); // 译文块 → 段落

function paintPart(p, { seg, part, layout }) {
  const box = document.createElement('div');
  box.className = 'seg';
  segOf.set(box, seg);
  const colors = sampleColors(p, part);
  const bg = cssColor(colors.bg);
  const family = PT.FONTS[config.pdfFont] || PT.FONTS.serif;
  const px = (n) => `${n * scale}px`;
  // 行与行之间的空隙也要挡住，不然选文字会选到下面的原文
  const shield = document.createElement('div');
  shield.className = 'shield';
  Object.assign(shield.style, { left: px(part.x0), top: px(part.top), width: px(part.x1 - part.x0), height: px(part.bottom - part.top) });
  box.append(shield);
  for (const l of [...(part.caps || []), ...part.lines]) {
    const c = document.createElement('div');
    c.className = 'cover';
    const up = Math.min(l.up, 1.15 * l.size);
    const down = Math.min(l.down, 0.7 * l.size);
    Object.assign(c.style, { left: px(l.x0 - 1.5), top: px(l.y - up), width: px(l.x1 - l.x0 + 3), height: px(up + down), background: bg });
    box.append(c);
  }
  if (!layout) return p.overlay.append(box);
  const { fs } = layout;
  // 行首放一根高度已知的支柱，它的底边就是基线，这样不管什么字体，基线都能对准原文的位置
  const lineEl = (x, y, up = 0) => {
    const strut = Object.assign(document.createElement('span'), { className: 'strut' });
    const height = Math.max(1.1 * fs, up + 0.5);
    strut.style.height = px(height);
    const el = document.createElement('div');
    el.className = 'line';
    Object.assign(el.style, { left: px(x), top: px(y - height), fontSize: px(fs), fontFamily: family, color: cssColor(colors.fg), fontWeight: seg.bold ? 700 : 400 });
    el.append(strut);
    return el;
  };
  if (layout.prefix) {
    const el = lineEl(layout.prefix.x, layout.prefix.y);
    el.append(layout.prefix.text);
    box.append(el);
  }
  for (const line of layout.lines) {
    const el = lineEl(line.x, line.y, line.up);
    if (line.letter) el.style.letterSpacing = px(line.letter);
    if (line.word) el.style.wordSpacing = px(line.word);
    let run = null;
    for (const u of line.units) {
      if (u.atom) {
        run = null;
        const node = atomNode(u.atom, fs, bg);
        if (line.letter) node.style.marginRight = px(line.letter);
        el.append(node);
        continue;
      }
      const style = u.space ? run?.style ?? '' : `${u.bold && !seg.bold ? 'b' : ''}${u.mono ? 'm' : ''}`;
      if (!run || run.style !== style) {
        run = { style, el: document.createElement('span') };
        if (style.includes('b')) run.el.style.fontWeight = 700;
        if (style.includes('m')) Object.assign(run.el.style, { fontFamily: PT.FONTS.mono, fontSize: `${PT.MONO_SCALE}em` });
        el.append(run.el);
      }
      run.el.append(u.space ? ' ' : u.text);
    }
    box.append(el);
  }
  linkCites(box);
  p.overlay.append(box);
}

function paintPage(p) {
  p.overlay.replaceChildren();
  for (const item of placed.get(p.index) || []) paintPart(p, item);
}

function place(seg, translation) {
  seg.translation = translation;
  const layouts = PT.typeset(seg, translation, config.pdfFont === 'sans' ? 'sans' : 'serif');
  seg.parts.forEach((part, i) => {
    const item = { seg, part, layout: layouts[i]?.lines.length ? layouts[i] : null };
    if (!placed.has(part.page)) placed.set(part.page, []);
    placed.get(part.page).push(item);
    const p = pages[part.page];
    if (!p.rendered) return;
    paintPart(p, item);
    coverCites(p);
  });
}

function setView(translated) {
  translatedView = translated;
  mark([]);
  if (spot) mark(spot);
  document.body.classList.toggle('show-original', !translated);
  for (const b of $('view').children) b.setAttribute('aria-pressed', (b.dataset.view === 'translated') === translated);
}
for (const b of $('view').children) {
  b.disabled = true;
  b.onclick = () => chooseView(b.dataset.view === 'translated');
}
/** 用户自己切换：还没译过的论文，切到译文就开始翻译 */
function chooseView(translated) {
  setView(translated);
  if (translated && job?.untouched) job.start();
}

/** 换了字体：译好的段落重新排一遍 */
function setFont(font) {
  config.pdfFont = font;
  PT.api('setFont', { font });
  placed.clear();
  pages.forEach((p) => p.overlay.replaceChildren());
  for (const s of segments) if (s.translation) place(s, s.translation);
}

// ---------- 边栏：论文介绍 ----------

let side = null;
let segments = [];

const readable = (seg, text) => PT.fillTokens(text || '', (i) => seg.atoms[i]?.text || '').slice(0, 3000);
const sourceOf = (seg) => (seg ? readable(seg, seg.text) : '');

// 屏幕坐标 → 页面坐标
function pagePoint(x, y) {
  for (const p of near) {
    const r = p.el.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return { p, x: (x - r.left) / scale, y: (y - r.top) / scale };
  }
  return null;
}

function segmentAt(node, rect) {
  const box = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest('.seg');
  if (box) return segOf.get(box);
  const at = rect && pagePoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
  if (!at) return null;
  return segments.find((s) => s.parts.some((q) => q.page === at.p.index && at.x > q.x0 - 4 && at.x < q.x1 + 4 && q.lines.some((l) => at.y > l.y - l.size * 1.2 && at.y < l.y + l.size * 0.6))) || null;
}

// 在页面上标出一块地方：跳到参考文献、跳到说到代码的那句话时用
let marked = [];
function mark(boxes) {
  marked.forEach((n) => n.remove());
  marked = boxes.map(({ p, x0, y0, x1, y1, name = '' }) => {
    const n = document.createElement('div');
    n.className = `mark ${name && `only-${name}`}`;
    Object.assign(n.style, { left: `${(x0 / p.w) * 100}%`, top: `${(y0 / p.h) * 100}%`, width: `${((x1 - x0) / p.w) * 100}%`, height: `${((y1 - y0) / p.h) * 100}%` });
    p.el.append(n);
    return n;
  });
}

let library = null;

// 左右两边打开或收起时阅读区宽度会变，按新宽度重排，并让正在看的那一处留在原来的高度
function layout(anchor) {
  const box = main.getBoundingClientRect();
  const r = anchor?.getBoundingClientRect();
  const [x, y] = r ? [(r.left + r.right) / 2, r.top] : [box.left + main.clientWidth / 2, box.top + main.clientHeight * 0.35];
  const at = pagePoint(x, y);
  const top = !anchor && main.scrollTop < 4; // 本来就在最上面，宽度变了也留在最上面
  const right = side?.isOpen ? PT.SIDE_WIDTH : 0;
  library?.fit(innerWidth - right - PT.LIBRARY_WIDTH >= 640);
  const before = main.clientWidth;
  document.body.classList.toggle('with-side', right > 0);
  document.body.classList.toggle('with-library', Boolean(library?.visible));
  if (main.clientWidth === before) return;
  if (autoFit) setScale(null);
  if (top) main.scrollTop = 0;
  else if (at) main.scrollTop = at.p.el.offsetTop + at.y * scale - (y - box.top);
}

// 跳到正文里提到代码、数据集的那句话并高亮。candidates 依次试：那句话、网址
let spot = null;
function jumpToSpot(blocks, candidates) {
  const lines = blocks.filter((b) => !b.ref).flatMap((b) => b.lines.map((l) => ({ b, l, text: PT.squash(l.str) })));
  let all = '';
  for (const x of lines) {
    x.at = all.length;
    all += x.text;
  }
  for (const c of candidates) {
    const want = PT.squash(c?.replace(/^https?:\/\//, ''));
    const at = want.length > 5 ? all.indexOf(want) : -1;
    if (at < 0) continue;
    const hit = lines.filter((x) => x.text && x.at < at + want.length && x.at + x.text.length > at);
    const box = (b, l, name) => ({ p: pages[b.page], x0: l.x0 - 2, x1: l.x1 + 2, y0: l.y - 0.86 * l.size, y1: l.y + 0.3 * l.size, name });
    // 看译文时原文那几行的位置和译文对不上，所以高亮整段；没翻译的部分两种视图都露着原文
    const boxes = hit.map(({ b, l }) => box(b, l, b.type === 'skip' || !b.type ? '' : 'original'));
    for (const b of new Set(hit.map((x) => x.b))) if (b.type !== 'skip' && b.type) boxes.push({ p: pages[b.page], x0: b.x0 - 3, x1: b.x1 + 3, y0: b.top - 1, y1: b.bottom + 1, name: 'translated' });
    spot = boxes;
    mark(boxes);
    const { b, l } = hit[0];
    main.scrollTo({ top: pages[b.page].el.offsetTop + l.y * scale - main.clientHeight * 0.35, behavior: 'smooth' });
    return true;
  }
  return false;
}
// 点一下正文就收起高亮
main.addEventListener('mousedown', () => {
  if (!spot) return;
  spot = null;
  mark([]);
});

function jumpTo(ref) {
  spot = null;
  const p = pages[ref.page];
  main.scrollTo({ top: p.el.offsetTop + ref.y * scale - main.clientHeight * 0.3 });
  mark([{ p, x0: ref.x0 - 4, x1: ref.x1 + 4, y0: ref.y - 2, y1: ref.bottom + 1 }]);
}

function startSide(paper) {
  side = new PT.Side({ top: PT.BAR_HEIGHT, paper, onLayout: (_, anchor) => layout(anchor), onClose: () => mark([]), onJump: jumpTo });
  side.bindCites(main, (t) => {
    const node = t.closest?.('a.cite');
    return node && {
      node, refs: node.dataset.ref.split(' ').map((i) => refs[i]),
      passage: () => sourceOf(segmentAt(node, node.getBoundingClientRect())),
    };
  });
}

/** onCover 是封面上写着的作者：论文库没有收录、或者现在查不了时也能点 */
function markAuthors(ref, onCover) {
  if (!ref.title && !ref.arxiv) return;
  main.addEventListener('click', (e) => {
    const a = e.target.closest?.('a.author');
    if (!a) return;
    e.preventDefault();
    if (getSelection().isCollapsed) side.openAuthor(a.dataset.name, ref, a);
  });
  const use = (names) => {
    people = [...names, ...onCover.filter((n) => !PT.whoIs(names, n))];
    findNames = PT.nameFinder(people);
    pages.slice(0, front + 1).filter((p) => p.rendered).forEach(addLinks);
  };
  PT.api('authors', { ref }).then(use, () => use([]));
}

// ---------- 翻译 ----------

function showState() {
  const d = PT.describe(job);
  $('status').textContent = d.text;
  showProgress(job);
  $('status').classList.toggle('bad', job.state === 'error');
  $('progress').style.width = `${d.pct}%`;
  $('action').hidden = !d.action;
  $('action').textContent = PT.actionLabel(job, d.action);
  $('action').onclick = () => {
    if (d.action === 'pause') job.pause();
    else if (d.action === 'redo') redo();
    else if (job.untouched) chooseView(true);
    else job.start();
  };
  if (job.untouched && translatedView) setView(false);
  $('range').hidden = false;
  PT.showRange($('range'), job);
  const m = PT.modelLabel(job);
  $('model').hidden = false;
  $('model').querySelector('span').textContent = m.text;
  $('model').title = m.title;
}
document.head.append(PT.el('style', '', PT.TIP_CSS));
const showProgress = PT.progressTip(document.querySelector('header'), $('status'));
$('range').innerHTML = PT.rangeSwitch();
$('range').onclick = (e) => e.target.dataset.range && job && PT.chooseRange(job, e.target.dataset.range);
const redo = () => (location.search = `?fresh=1&file=${file}`);
const models = PT.modelMenu({ onPick: (c) => job.setModel(c), redo: () => job.reused.length > 0, onRedo: redo });
$('model').append(PT.icon('down', 14));
$('model').onclick = () => models.toggle($('model'));
const more = PT.moreMenu(() => [
  { label: T`译文字体`, value: config?.pdfFont || 'serif', options: [['serif', T`宋体`], ['sans', T`黑体`]], pick: setFont },
  null,
  { text: T`打开知识库`, run: () => PT.api('openKb') },
  { text: T`用浏览器打开原 PDF`, run: () => (location.href = source) },
  { text: T`全部设置`, run: () => PT.api('openOptions') },
]);
$('more').append(PT.icon('gear'));
$('more').onclick = () => more.toggle($('more'));
$('note').append(PT.icon('note'));
$('note').onclick = () => {
  const text = PT.selectedText();
  side?.openNotes(text && `${text} (p. ${currentPage() + 1})`);
};

async function translate() {
  const data = [];
  for (const p of pages) {
    $('status').textContent = T`正在分析版面 ${p.index + 1}/${pages.length}`;
    data.push(await PT.extractPage(p.page, pdfjs.OPS));
  }
  const found = PT.analyze(data, source);
  const { title, abstract } = found;
  segments = found.segments;
  refs = found.refs.map((r, id) => ({ ...PT.parseReference(r.text), ...r, id }));
  findCites = PT.citeFinder(refs);
  await readLinkedCites();
  startSide({ title, abstract });
  front = found.front;
  markAuthors({ title, raw: title, doi, arxiv: PT.arxivId(source) || found.arxiv }, found.people);
  near.forEach(addLinks);
  if (title) {
    $('name').textContent = title;
    document.title = title;
  }
  if (!segments.length) {
    $('status').textContent = data.some((d) => d.items.length) ? T`没有找到可以翻译的正文` : T`这个 PDF 没有文字层（可能是扫描件），暂时翻译不了`;
    return;
  }
  await document.fonts.ready;
  for (const b of $('view').children) b.disabled = false;
  const open = PT.findOpen({
    text: found.blocks.filter((b) => !b.ref).map((b) => b.str).join('\n'),
    links: pages.flatMap((p) => p.annotations || []).map((a) => a.url).filter(Boolean),
  });
  library.onSpot = (label, url) => jumpToSpot(found.blocks, [open.where[label], url]);
  const signals = { head: found.head, open };
  library.signals = { ...signals, doi, arxiv: found.arxiv };
  job = new PT.Job({
    segments,
    context: { title, abstract },
    config,
    rank: (s) => {
      const part = s.parts[0];
      const y = pages[part.page].el.offsetTop + part.top * scale - main.scrollTop;
      return y < -50 ? main.clientHeight - 2 * y : y;
    },
    needs: pagesNeeded,
    pageOf: (s) => [...new Set(s.parts.map((x) => x.page + 1))],
    pageCount: pages.length,
    mode,
    signals,
    paper: { url: source, title, doi, arxiv: found.arxiv, format: 'pdf', refs: refs.map((r) => r.title), refInfo: PT.refInfo(refs), people: found.people },
    onSegment: place,
    onState: showState,
    onSaved: () => {
      side.paper.paper = job.paperId;
      library.refresh(job.paperId);
      library.takeSpot(job.paperId);
    },
  });
  job.start();
}

chrome.runtime.onMessage.addListener((m) => {
  if (m?.type === 'pt-toggle' && job) chooseView(!translatedView);
  if (m?.type === 'pt-library') library?.refresh();
});

open().catch((e) => fail(T`出错了：${e.message}`));
