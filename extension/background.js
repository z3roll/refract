import './lib/build.js';
import './lib/words-tw.js';
import './lib/words-en.js';
import './lib/i18n.js';
import { getSettings, saveSettings, isConfigured, activeModel, LOCAL } from './lib/settings.js';
import { systemPrompt, userPrompt, SegmentParser, ASK, ASK_VERSION, withoutThinking, speaks } from './lib/prompt.js';
import { streamOpenAI, listModels } from './lib/openai.js';
import { bibtex } from './lib/cite.js';
import { readZotero } from './lib/zotero.js';
import { restartHost, streamLocal, localStatus, setupLocal, loginLocal, logoutLocal, cloudCall, NEED } from './lib/local.js';
import { keyFor, refKeyFor, read, write } from './lib/cache.js';
import * as library from './lib/library.js';
import * as cloud from './lib/cloud.js';
import './lib/candy.js';
import './lib/names.js';
import './lib/signals.js';
import { findVenue, venueOf, describeVenue, matchVenue } from './lib/venue.js';
import { paperMarkdown, fileName } from './lib/markdown.js';
import { fetchInTab, reachable, saveFile, filesSize, removeFiles, removeAllFiles } from './lib/files.js';
import { fromCrossref, fromOpenAlex, searchOpenAlex, doiOf, titlesOf, arxivDoi, bareDoi } from './lib/refsource.js';
import { lookupPaper, pdfsOf, checkOpenAlexKey } from './lib/papers.js';
import { authorsOf, authorInfo, pick } from './lib/authors.js';
import { LlmError } from './lib/errors.js';
import * as spend from './lib/spend.js';

const VIEWER = chrome.runtime.getURL('viewer/viewer.html');

// API key 存在 storage.local 里，不让注入网页的脚本读到。
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });

// 界面语言：后台启动时读一次，设置里改了跟着换
const title = () => chrome.action.setTitle({ title: T`Refract：翻译这篇论文，再点一次切换原文和译文` });
const speaking = getSettings().then((s) => T.set(s.ui)).then(title);
async function buildMenus() {
  await speaking;
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: 'settings', title: T`选择模型和设置`, contexts: ['action'] });
  chrome.contextMenus.create({ id: 'library', title: T`打开知识库`, contexts: ['action'] });
  chrome.contextMenus.create({ id: 'translate', title: T`翻译这个页面`, contexts: ['action'] });
}
chrome.storage.local.onChanged.addListener(({ settings: c }) => {
  if (!c || (c.oldValue?.ui || 'auto') === (c.newValue?.ui || 'auto')) return;
  T.set(c.newValue?.ui || 'auto');
  title();
  buildMenus();
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await chrome.storage.local.set({ loaded: await fingerprint() });
  await buildMenus();
  if (reason !== 'install') return;
  const settings = await getSettings();
  if (!settings.provider) {
    // 本机已经登录好的直接用，省掉一次设置。Antigravity 的使用条款有限制，要用户自己选。
    for (const provider of ['claude', 'codex']) {
      const status = await localStatus(provider).catch(() => null);
      if (!status?.loggedIn) continue;
      await saveSettings({ provider });
      break;
    }
  }
  // 已经自动选好也打开设置页，让用户看到用的是什么、在哪里换。
  chrome.runtime.openOptionsPage();
});

// 从文件夹加载的插件，文件改了以后后台还是旧的，要重新加载才会更新。
// 加载时记下后台代码的指纹，之后和磁盘上的比，不一样就提醒用户重新加载。
const CODE = ['background.js', ...['authors', 'build', 'cache', 'cite', 'cloud', 'zotero', 'refsource', 'refs', 'errors', 'files', 'library', 'local', 'openai', 'papers', 'prompt', 'settings', 'signals', 'venue', 'venues', 'candy', 'names', 'i18n', 'words-tw', 'words-en', 'markdown'].map((n) => `lib/${n}.js`)];

async function fingerprint() {
  const parts = await Promise.all(CODE.map((f) => fetch(chrome.runtime.getURL(f)).then((r) => r.text())));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('\n')));
  return [...new Uint8Array(hash, 0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 过了 24 小时的浏览记录：后台启动后清一遍，打开论文时再清一遍；没清到的也不会显示。
// 等一会儿再清：后台常常就是因为打开论文才启动的，先让那篇重新计时
setTimeout(() => library.sweepRecent().catch(() => {}), 10000);

async function isStale() {
  if (chrome.runtime.getManifest().update_url) return false; // 从商店安装的由 Chrome 负责更新
  const { loaded } = await chrome.storage.local.get('loaded');
  return Boolean(loaded) && loaded !== await fingerprint();
}

chrome.contextMenus.onClicked.addListener(({ menuItemId }, tab) => {
  if (menuItemId === 'translate') run(tab, true);
  if (menuItemId === 'settings') openOptions(tab);
  if (menuItemId === 'library') openKb();
});

/** 记下是从哪一页打开的，设置页的“返回”要用 */
async function openOptions(from, section) {
  await chrome.storage.session.set({ optionsFrom: from?.id });
  if (section) await chrome.tabs.create({ url: `${chrome.runtime.getURL('options/options.html')}#${section}` });
  else await chrome.runtime.openOptionsPage();
}

const KB = chrome.runtime.getURL('kb/kb.html');

// 已经开着就切过去。from 是刚才点图标的那个网页，知识库里给一个“还是要翻译它”的按钮
async function openKb(from = null, abstract = false) {
  // Safari 没有 getContexts，在标签页里找
  const [opened] = await (chrome.runtime.getContexts?.({ contextTypes: ['TAB'], documentUrls: [KB] })
    ?? chrome.tabs.query({}).then((tabs) => tabs.filter((t) => t.url?.startsWith(KB)).map((t) => ({ tabId: t.id, windowId: t.windowId })))).catch(() => []);
  if (from) await chrome.storage.session.set({ from: { id: from.id, title: from.title || from.url, abstract, at: Date.now() } });
  if (!opened) return void chrome.tabs.create({ url: KB });
  await chrome.tabs.update(opened.tabId, { active: true });
  await chrome.windows.update(opened.windowId, { focused: true });
}

// 阅读页发现后台是旧版时会请求重新加载插件；重新加载会关掉阅读页，这里再打开
chrome.storage.local.get('reopen').then(async ({ reopen }) => {
  if (!reopen) return;
  await chrome.storage.local.remove('reopen');
  await chrome.storage.local.set({ loaded: await fingerprint() }); // 先更新指纹，免得重新打开的页面又提示一次
  if (Date.now() - reopen.at < 60000) for (const url of reopen.urls) chrome.tabs.create({ url });
});

// ---------- 点击图标 ----------

chrome.action.onClicked.addListener((tab) => run(tab));

// 论文的 PDF 和网页全文就翻译（再点切换原文和译文）；摘要页和其他页面打开知识库。force 为 true 时不判断，直接翻译
async function run(tab, force = false) {
  const url = tab.url || '';
  if (url.startsWith(VIEWER)) {
    chrome.tabs.sendMessage(tab.id, { type: 'pt-toggle' }).catch(() => {});
    return;
  }
  if (url.startsWith(KB)) return;
  const probe = await probePage(tab.id);
  const looksPdf = /\.pdf($|[?#])/i.test(url) || /^https?:\/\/(www\.)?arxiv\.org\/pdf\//.test(url);
  const pdfs = probe?.type === 'application/pdf' ? [url.split('#')[0]] : !probe && looksPdf ? [url] : probe?.pdfs || [];
  if (probe?.active) return void chrome.tabs.sendMessage(tab.id, { type: 'pt-toggle' }).catch(() => {});
  const known = probe && (await library.listPapers()).some((p) => p.formats.html?.url === url.split('#')[0]);
  const readable = probe && (force || (!probe.thin && (probe.paper || known)));
  if (!pdfs.length && !readable) return openKb(probe && tab, probe?.thin);
  if (!isConfigured(await getSettings())) return openOptions(tab);
  // 都开新标签页，原来的页面不动
  if (pdfs.length) return openPdf(tab, pdfs, probe?.type === 'application/pdf');
  const copy = await chrome.tabs.duplicate(tab.id);
  if (copy) await startWhenReady(copy.id, '');
}

// pdfs 里第一个是这篇论文的固定地址，后面的是备用的下载地址。shown：标签页里显示的就是这个 PDF，由阅读页自己来取，见 pdfFromTab
async function openPdf(tab, pdfs, shown = false) {
  const tabId = tab.id;
  const [url] = pdfs;
  if (!shown && /^https?:/.test(url) && !/^https?:\/\/([\w-]+\.)?arxiv\.org\//.test(url)) {
    // 先在网页里取，插件自己不去连：有的网站看到插件的请求，连网页里的也一起拦
    chrome.action.setBadgeText({ tabId, text: '…' }).catch(() => {});
    const file = await fetchInTab(tabId, pdfs);
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
    if (file) await saveFile(url, file);
    else if (pdfs.length > 1 && !(await reachable(url))) return tellPage(tabId, T`没能取到这篇论文的 PDF。请先确认你在这个网站能下载它（可能要登录，或者通过学校的网络访问），再点一次插件图标。`);
  }
  await chrome.tabs.create({ url: viewerUrl(url), index: tab.index + 1, openerTabId: tabId });
}

/** 有标签页正开着这个 PDF 的话，取它已经加载好的那一份存下来。返回有没有取到 */
async function pdfFromTab({ url }) {
  const plain = (u) => (u || '').split('#')[0];
  const tabs = (await chrome.tabs.query({})).filter((t) => plain(t.url) === plain(url) && t.status !== 'unloaded').sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  for (const t of tabs.slice(0, 3)) {
    const file = await fetchInTab(t.id, [plain(url)]);
    if (!file) continue;
    await saveFile(url, file);
    return true;
  }
  return false;
}

const tellPage = (tabId, text) => chrome.scripting.executeScript({
  target: { tabId },
  args: [text],
  func: (message) => {
    document.getElementById('pt-notice')?.remove();
    const box = Object.assign(document.createElement('div'), { id: 'pt-notice', textContent: message, role: 'alert' });
    box.style.cssText = 'all:initial;position:fixed;top:16px;left:50%;transform:translateX(-50%);max-width:460px;box-sizing:border-box;padding:14px 18px;border-radius:10px;background:#0b1020;color:#fff;font:14px/1.6 -apple-system,"PingFang SC",sans-serif;box-shadow:0 8px 30px rgb(0 0 0/.3);z-index:2147483647';
    document.documentElement.append(box);
    setTimeout(() => box.remove(), 9000);
  },
}).catch(() => {});

// mode：'library' 从文献库打开，只读存档，不自动翻译；'fresh' 用当前模型重译；不填就是正常翻译
const viewerUrl = (url, mode) => `${VIEWER}?${mode ? `${mode}=1&` : ''}file=${encodeURIComponent(url)}`;

async function probePage(tabId) {
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const has = (s) => Boolean(document.querySelector(s));
        const heading = (re) => [...document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')].some((h) => re.test(h.textContent.trim()));
        // 学术网站给搜索引擎准备的信息最可靠；没有的话，既有摘要又有参考文献也算
        const paper = has('meta[name="citation_title" i], meta[name="citation_doi" i], meta[name="citation_author" i], article.ltx_document, .ltx_page_content')
          || (heading(/^(\d+\.?\s*)?(references|bibliography|参考文献)$/i) && (heading(/^(abstract|摘要)$/i) || has('#abstract, .abstract')));
        // 出版社的在线阅读页：网页里套着一个 PDF。ACM、Wiley、Taylor & Francis、Science 等用同一套网站程序，网址里都有 /doi/epdf/
        const doi = location.pathname.match(/^(.*\/doi\/)(?:epdf|pdf|pdfdirect|reader)\/(10\.\d{4,9}\/.+)$/);
        let pdfs = [];
        if (doi && document.contentType !== 'application/pdf') {
          const at = `${location.origin}${doi[1]}`;
          pdfs = [`${at}pdf/${doi[2]}`, `${at}pdf/${doi[2]}?download=true`, `${at}pdfdirect/${doi[2]}?download=true`];
        } else {
          // 其他网站（IEEE Xplore 等）看有没有占了大半个页面的 PDF 框
          for (const f of document.querySelectorAll('iframe, embed, object')) {
            const r = f.getBoundingClientRect();
            const src = f.src || f.data || '';
            if (!/^https?:/.test(src) || !(/pdf/i.test(src) || f.type === 'application/pdf') || r.width * r.height < 0.4 * innerWidth * innerHeight) continue;
            const u = new URL(src);
            u.hash = '';
            u.searchParams.delete('ref'); // IEEE 在这里带着来源页，每次都不一样
            pdfs = [u.href, src];
          }
        }
        // 只有摘要、没有正文的论文页（arXiv 摘要页、会议论文集的介绍页等）：不翻译
        let thin = false;
        if (paper && !pdfs.length && !has('article.ltx_document, .ltx_page_content')) {
          let body = 0;
          for (const el of document.querySelectorAll('p, div, [role="paragraph"]')) {
            const n = el.textContent.length;
            // 供复制的 BibTeX、EndNote 引用格式不算正文
            if (n >= 300 && !/^\s*(@\w+\s*\{|%0 |TY {2}-)/.test(el.textContent) && !el.closest('li, footer, nav, aside') && !el.querySelector('p, div, ul, ol, table, section, script, style')) body += n;
          }
          thin = body < (has('meta[name="citation_pdf_url" i]') ? 6000 : 3500);
        }
        return { pdfs, thin, type: document.contentType, active: Boolean(globalThis.__paperTranslator), leaving: Boolean(globalThis.__ptLeaving), paper };
      },
    });
    return r?.result;
  } catch {
    return null; // Chrome 自己的页面、应用商店，或没有授权的 file://
  }
}

async function startOnPage(tabId, mode = '') {
  const target = { tabId };
  await chrome.scripting.insertCSS({ target, files: ['content/html.css'] });
  const lang = T.resolve((await getSettings()).ui);
  await chrome.scripting.executeScript({ target, func: (m, l) => Object.assign(globalThis, { __ptMode: m, PT_LANG: l }), args: [mode, lang] });
  await chrome.scripting.executeScript({
    target,
    files: [...(lang === 'en' ? ['lib/words-en.js'] : lang === 'zh-TW' ? ['lib/words-tw.js'] : []), 'lib/i18n.js', 'lib/build.js', 'lib/tokens.js', 'lib/refs.js', 'lib/sources.js', 'lib/job.js', 'lib/candy.js', 'lib/names.js', 'lib/signals.js', 'content/ui.js', 'content/menus.js', 'content/folders.js', 'content/panel.js', 'content/side.js', 'content/labels.js', 'content/library.js', 'content/html.js'],
  });
}

// 从文献库打开：阅读时在当前标签页里打开，从知识库页面则开新标签页
async function openFromLibrary({ id, format, spot, newTab }, sender) {
  const paper = await library.findPaper(id);
  if (!paper) throw new Error(T`这篇论文已经不在文献库里`);
  const latest = Object.keys(paper.formats).sort((a, b) => paper.formats[b].at - paper.formats[a].at)[0];
  const kind = paper.formats[format] ? format : latest;
  const { url } = paper.formats[kind];
  if (spot) await chrome.storage.session.set({ spot: { paper: id, label: spot, url: paper.labels?.find((x) => x.id === spot)?.url || '', at: Date.now() } });
  const here = !newTab && sender.tab && !sender.url.startsWith(KB) ? sender.tab.id : null;
  // 在旧页面上做个记号，记号没了就说明新页面已经出来
  if (here && kind === 'html') await chrome.scripting.executeScript({ target: { tabId: here }, func: () => (globalThis.__ptLeaving = true) }).catch(() => {});
  const target = { url: kind === 'pdf' ? viewerUrl(url, 'library') : url };
  const tab = here ? await chrome.tabs.update(here, target) : await chrome.tabs.create(target);
  if (kind === 'html') startWhenReady(tab.id); // 论文主页（page）只打开，由用户在那里点图标
}

async function startWhenReady(tabId, mode = 'library') {
  for (let i = 0; i < 200; i++) {
    await new Promise((r) => setTimeout(r, 400));
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return;
    if (tab.status !== 'complete') continue;
    const probe = await probePage(tabId);
    if (!probe) return; // 打不开的网址
    if (probe.leaving) continue;
    if (!probe.active) await startOnPage(tabId, mode);
    return;
  }
}

// ---------- 翻译任务 ----------

const MAX_TRIES = 4;
const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException(T`已取消`, 'AbortError'));
    }, { once: true });
  });

const streamOf = (settings) => (LOCAL.includes(settings.provider) ? streamLocal : streamOpenAI);

/** 问一次模型并记下用量。tag: { kind, paper }。中途停掉的也花了 token，按已经发出和收到的字数估 */
async function metered({ tag, ...args }) {
  let got = '';
  const guess = () => ({ input: spend.guessTokens(args.system + args.user), cached: 0, output: spend.guessTokens(got), guessed: true });
  try {
    const r = await streamOf(args.settings)({ ...args, onText: (t) => {
      got += t;
      args.onText(t);
    } });
    spend.record(args.settings, tag, r.usage || guess());
    return r;
  } catch (e) {
    if (got || e.name === 'AbortError') spend.record(args.settings, tag, guess());
    throw e;
  }
}

// 太久没有新内容就放弃这一次，免得一直干等。timeout 是两次收到内容之间最多等多久
async function streamWithin(timeout, args) {
  const ctl = new AbortController();
  let timer;
  const touch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ctl.abort(), timeout);
  };
  touch();
  try {
    return await metered({
      ...args,
      signal: args.signal ? AbortSignal.any([args.signal, ctl.signal]) : ctl.signal,
      onText: (t) => {
        touch();
        args.onText(t);
      },
    });
  } catch (e) {
    if (ctl.signal.aborted && !args.signal?.aborted) throw new LlmError(T`模型 ${timeout / 1000} 秒没有回应`, { code: 'timeout', retryable: true });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const BATCH_TIMEOUT = 180000;
// 接口可能是先思考再回答的模型，多等一会儿
const ASK_TIMEOUT = { claude: 25000, codex: 60000, agy: 60000, openai: 60000 };

const scopeOf = (s) => `${s.provider}|${activeModel(s)}|${s.lang}`;

async function runBatch({ segments, context }, paper, signal, emit) {
  const settings = await getSettings();
  const scope = scopeOf(settings); // 中途换了模型，这一批仍算原来的
  if (!isConfigured(settings)) throw new LlmError(T`还没有选择翻译模型`, { code: 'config', fatal: true });
  const system = systemPrompt({ lang: settings.lang, ...context });
  const left = new Map(segments.map((s) => [s.id, s]));

  for (let attempt = 1; ; attempt++) {
    const batch = [...left.values()];
    const parser = new SegmentParser(batch, (id, text) => {
      const seg = left.get(id);
      if (!seg || !text) return;
      left.delete(id);
      emit({ type: 'segment', id, text, scope });
    });
    try {
      const { truncated } = await streamWithin(BATCH_TIMEOUT, {
        settings, system, user: userPrompt(batch), signal, tag: { kind: 'translate', paper }, onText: (t) => parser.push(t),
      });
      parser.end(!truncated);
      return { truncated };
    } catch (e) {
      if (e.name === 'AbortError' || !e.retryable || attempt >= MAX_TRIES) throw e;
      if (!left.size) return { truncated: false };
      await sleep(Math.min(60, e.retryAfter || 2 ** attempt) * 1000 + Math.random() * 500, signal);
    }
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'pt-ask') return serveAsk(port);
  if (port.name !== 'pt-translate') return;
  const running = new Map();
  const send = (msg) => {
    try {
      port.postMessage(msg);
    } catch {
      // 页面已经关掉
    }
  };
  // 这一次打开的论文：译好的段落先攒着，隔一会儿一起记到它名下
  let session = null;
  let timer;
  const scopes = new Set(); // 这个连接里用过的模型
  // 这个模型下全文各段的键，按文中顺序；导出时要按这个顺序排
  const orders = new Map();
  const orderIn = async (scope) => {
    if (!orders.has(scope)) orders.set(scope, await Promise.all(session.texts.map((t) => keyFor(scope, t))));
    return orders.get(scope);
  };
  const flush = async () => {
    clearTimeout(timer);
    timer = null;
    if (!session) return;
    const { pending, id, paper } = session;
    session.pending = new Map();
    for (const [scope, sizes] of pending) await library.addKeys(id, paper, scope, sizes, session.done, session.total, await orderIn(scope));
    // 第一次有译文了，侧栏里的“未翻译”要去掉
    if (session.done && !session.told) {
      session.told = true;
      tell();
    }
  };
  const tell = () => chrome.tabs.sendMessage(port.sender.tab.id, { type: 'pt-library' }).catch(() => {});
  // 论文一打开就存下摘要、按标题查标签，不等翻译，也不用模型。做过的不会重做
  const enter = async (id, { abstract, signals, paper }) => {
    await library.saveSource(id, { abs: abstract, refs: paper.refs, info: paper.refInfo });
    if (await labelPaper(id, { ...signals, doi: paper.doi, arxiv: paper.arxiv })) tell();
    await saveAuthors(id, paper.people);
  };
  port.onDisconnect.addListener(() => {
    running.forEach((c) => c.abort());
    flush();
  });
  port.onMessage.addListener(async (msg) => {
    if (msg.type === 'lookup') {
      const settings = await getSettings();
      const fresh = msg.mode === 'fresh';
      const { id, hits, used } = await library.openPaper(msg.paper, msg.texts, { scope: scopeOf(settings), lang: settings.lang, fresh, peek: msg.mode === 'library' });
      session = { id, texts: msg.texts, paper: msg.paper, mode: msg.mode, fresh, pending: new Map(), have: new Set(msg.texts.filter((_, i) => hits[i])), done: hits.filter(Boolean).length, total: hits.length };
      await library.visit(msg.paper, msg.texts.length).then(() => void enter(id, msg).catch(() => {}), () => {});
      send({ type: 'lookup', id, hits, used: used.map((s) => s.split('|').slice(0, 2).join('|')) });
    } else if (msg.type === 'reject') {
      // 存下的译文核对不过，等着重译
      session.done -= msg.sources.filter((s) => session.have.delete(s)).length;
    } else if (msg.type === 'cancel') {
      running.forEach((c) => c.abort());
    } else if (msg.type === 'accept') {
      // 译文通过占位符校验后才写入缓存，坏结果不会留下来。
      const { scope } = msg;
      if (!scopes.has(scope)) return;
      const key = await keyFor(scope, msg.source);
      await write(key, msg.text);
      session.done++;
      if (!session.pending.has(scope)) session.pending.set(scope, {});
      session.pending.get(scope)[key] = new TextEncoder().encode(msg.text).length;
      timer ??= setTimeout(flush, 1500);
    } else if (msg.type === 'finish') {
      await flush();
      if (session.fresh && !msg.failed) await library.dropOldScopes(session.id, session.paper.format, scopeOf(await getSettings()));
      send({ type: 'saved' });
    } else if (msg.type === 'batch') {
      const ctl = new AbortController();
      running.set(msg.batch, ctl);
      try {
        const { truncated } = await runBatch(msg, session?.id, ctl.signal, (m) => {
          scopes.add(m.scope);
          send({ ...m, batch: msg.batch });
        });
        send({ type: 'done', batch: msg.batch, truncated });
      } catch (e) {
        const cancelled = e.name === 'AbortError';
        send({ type: 'error', batch: msg.batch, cancelled, code: e.code, message: e.message || String(e) });
      } finally {
        running.delete(msg.batch);
      }
    }
  });
});

// ---------- 论文介绍 ----------

const clip = (o, max) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, v.slice(0, max)]));

// 一个连接只问一个问题；页面断开连接就取消
function serveAsk(port) {
  const ctl = new AbortController();
  const send = (msg) => !ctl.signal.aborted && port.postMessage(msg);
  port.onDisconnect.addListener(() => ctl.abort());
  port.onMessage.addListener(async ({ kind, payload }) => {
    send({ type: 'start' }); // 页面靠这一条确认后台认识这种请求
    try {
      if (kind !== 'paper') return;
      const settings = await getSettings();
      if (!isConfigured(settings)) throw new LlmError(T`还没有选择翻译模型`, { code: 'config', fatal: true });
      const p = clip(payload, 6000);
      send({ type: 'done', text: await introduce(p, settings, ctl.signal, (text) => send({ type: 'text', text })) });
    } catch (e) {
      if (e.name !== 'AbortError') send({ type: 'error', message: e.message || String(e), code: e.code });
    }
  });
}

async function ask({ system, user: question }, tag, settings, signal, onText) {
  let user = question;
  for (let attempt = 1; ; attempt++) {
    let raw = '';
    try {
      await streamWithin(ASK_TIMEOUT[settings.provider], { settings, system, user, signal, tag, onText: (t) => {
        raw += t;
        const soFar = withoutThinking(raw);
        if (speaks(soFar, settings.lang, false)) onText(soFar); // 语言不对就先不显示，等重答
      } });
      const text = withoutThinking(raw).trim();
      if (!text) throw new LlmError(T`模型没有返回内容`, { retryable: true });
      if (speaks(text, settings.lang) || attempt >= 2) return text;
      user += `\n\nYour last answer was not written in ${settings.lang}. Write it again, entirely in ${settings.lang}.`;
    } catch (e) {
      if (e.name === 'AbortError' || !e.retryable || attempt >= 2) throw e;
      await sleep(Math.min(10, e.retryAfter || 1.5) * 1000, signal);
    }
  }
}

// 介绍的缓存不分模型：问过一次就一直用，换模型也不重问
async function remember(paper, key, text) {
  await write(key, text);
  if (paper) library.addExtra(paper, key, text.length * 3);
}

// 介绍跟着被引论文走，在哪篇里看过都不用再问；“为什么引用”跟着这一处的段落走
async function introduce(p, settings, signal, onText) {
  const { lang } = settings;
  const tag = { kind: 'intro', paper: p.paper };
  const refKey = await refKeyFor(refName(p));
  const whyKey = await keyFor(`why${ASK_VERSION}|${lang}`, [refKey, p.title, p.passage].join('\n'));
  const [ref, why] = [await read(refKey), await read(whyKey)];
  const both = (a, w) => `<about>${a}</about>\n<why>${w}</why>`;
  // 当时没查到摘要、现在有了，就重写一次介绍
  const about = ref?.thin?.[lang] && p.abstract ? '' : ref?.about?.[lang];
  if (about && why) return both(about, why);
  if (about) {
    onText(both(about, ''));
    const text = await ask(ASK.why({ ...p, about }, lang), tag, settings, signal, (t) => onText(both(about, t)));
    await remember(p.paper, whyKey, text);
    return both(about, text);
  }
  const text = await ask(ASK.paper(p, lang), tag, settings, signal, onText);
  const part = (tag) => text.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1].trim();
  if (part('about')) {
    await library.updateRef(refKey, (old) => ({ about: { ...old.about, [lang]: part('about') }, thin: { ...old.thin, [lang]: !p.abstract } }));
    if (p.paper) library.addExtra(p.paper, refKey, part('about').length * 3);
    if (part('why')) await remember(p.paper, whyKey, part('why'));
  }
  return text;
}

// ---------- 整理未分类的论文、提取概念 ----------

/** 分批问模型，每批的回答交给 use(第几篇 → 内容) */
async function askInBatches(kind, list, size, question, use) {
  const settings = await getSettings();
  if (!isConfigured(settings)) throw new LlmError(T`还没有选择模型`, { code: 'config' });
  for (let i = 0; i < list.length; i += size) {
    const part = list.slice(i, i + size);
    const sources = await library.readSources(part.map((p) => p.id));
    const text = await ask(await question(part.map((p) => ({ title: p.title, abs: (sources[p.id].abs || '').slice(0, 600) })), settings.lang), { kind }, settings, new AbortController().signal, () => {});
    await use([...text.matchAll(/<p id="?(\d+)"?>([\s\S]*?)<\/p>/g)].filter((m) => part[m[1] - 1]).map((m) => ({ id: part[m[1] - 1].id, text: m[2] })));
  }
}

/** 把未分类的论文放进现有的文件夹，不新建文件夹。返回 { placed: [id], left: 没有合适位置的篇数 } */
async function assignPapers() {
  const folders = library.folderTree(await library.listFolders());
  if (!folders.length) throw new Error(T`还没有文件夹，先建几个再分配`);
  const loose = (await library.listPapers()).filter((p) => p.title && !library.homesOf(p, folders).length);
  const placed = [];
  await askInBatches('sort', loose, 25, (papers) => ASK.assign({ papers, folders: folders.map((f) => f.path) }), async (rows) => {
    placed.push(...await library.assignFolders(rows.map(({ id, text }) => ({ id, folder: folders[Number(text.match(/\d+/)?.[0]) - 1]?.id }))));
  });
  return { placed, left: loose.length - placed.length };
}

/** 给还没有概念的论文提取概念和一句话概括，知识库的详情和“主题相近的”要用 */
async function extractConcepts(ids) {
  const todo = (await library.listPapers()).filter((p) => ids.includes(p.id) && !p.tags && p.title);
  const used = new Map();
  for (const t of (await library.listPapers()).flatMap((p) => p.tags || [])) used.set(t, (used.get(t) || 0) + 1);
  const field = (text, tag) => text.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1].trim() || '';
  let count = 0;
  await askInBatches('concept', todo, 12, (papers, lang) => ASK.concepts({ papers, tags: [...used].sort((a, b) => b[1] - a[1]).slice(0, 80).map(([t]) => t) }, lang), async (rows) => {
    const results = rows.map(({ id, text }) => ({ id, gist: field(text, 'gist').replace(/([\u4e00-\u9fff])(?=[A-Za-z0-9])|([A-Za-z0-9%])(?=[\u4e00-\u9fff])/g, '$1$2 ').slice(0, 300), tags: [...new Set(field(text, 'tags').split(/[;；]/).map((t) => t.trim().slice(0, 40)).filter(Boolean))].slice(0, 8) }));
    results.flatMap((r) => r.tags).forEach((t) => used.set(t, (used.get(t) || 0) + 1));
    await library.saveConcepts(results);
    count += results.length;
  });
  return count;
}

// ---------- 自动标签 ----------

const [PINK, , ORANGE, YELLOW, , GREEN, TEAL, SKY, BLUE, PURPLE, MAGENTA] = globalThis.PT_CANDY;
const RANK_COLORS = { 'ccf:a': PINK, 'ccf:b': ORANGE, 'ccf:c': YELLOW, 'core:a*': PURPLE, 'core:a': BLUE, 'core:b': SKY, 'core:c': TEAL };
/** 同一个会议总是同一种颜色，并且不和级别标签撞色 */
const venueColor = (name) => {
  const free = globalThis.PT_CANDY.filter((c) => !Object.values(RANK_COLORS).includes(c) && c !== GREEN && c !== MAGENTA).concat(TEAL, SKY);
  return free[[...name].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7) % free.length];
};

const describedLabels = async () => (await library.listLabels()).map(describeVenue);

const OPEN_RULES = 3; // 认代码和数据集的规则改了就加一
const PLACE = ['ccf', 'core', 'venue'];
const OPEN = ['dataset', 'github'];
const openLabels = ({ code, data }) => [
  ...(data ? [{ id: 'dataset', name: 'Dataset', color: GREEN, side: 'right', url: typeof data === 'string' ? data : '' }] : []),
  ...(code ? [{ id: 'github', name: 'Code', color: MAGENTA, side: 'right', url: code }] : []),
];

const labelling = new Map();
/**
 * 查一篇论文的自动标签。signals: { head: 首页文字, meta: { venue, year }, open: { code, data, rough } | null, doi, arxiv }，都可以没有，有标题就能查级别。
 * 已经查定的不再查；again 为 true 时全部重来。返回 { venue: 查到没有, failed: 是不是有论文库没查成, restored: 没查到、用回了上次的 }，不用查就是 null
 */
async function labelPaper(id, signals, again = false) {
  if (labelling.has(id)) {
    if (!again) return null;
    await labelling.get(id).catch(() => {});
  }
  const work = findLabels(id, signals || {}, again);
  labelling.set(id, work);
  try {
    return await work;
  } finally {
    if (labelling.get(id) === work) labelling.delete(id);
  }
}

/** 发表处 → 级别和会议标签 */
function placeLabels(venue) {
  const rank = (kind, name, value) => (value ? [{ id: `${kind}:${value.toLowerCase()}`, name: `${name} ${value}`, color: RANK_COLORS[`${kind}:${value.toLowerCase()}`], side: 'left' }] : []);
  return [...rank('ccf', 'CCF', venue.ccf), ...rank('core', 'CORE', venue.core), { id: venue.id, name: venue.name, color: venueColor(venue.name), side: 'left', text: `${venue.side || ''}${venue.year ? `'${String(venue.year).slice(-2)}` : ''}` }];
}

/** 发表年份比放上 arXiv 还早两年以上：是以前从论文模板的示例里认错的，不能信 */
const misdated = (p) => Boolean(p.labels?.some((l) => l.id.startsWith('venue:') && !l.own && Number(l.text?.match(/(\d\d)$/)?.[1]) < Number(p.id.match(/^arxiv:(\d\d)\d\d\./)?.[1]) - 1));

async function findLabels(id, { head = '', meta = null, open = null, doi = '', arxiv = '' }, again) {
  const p = await library.findPaper(id);
  if (!p) return null;
  const paper = { title: p.title, doi: doi || id.match(/^doi:(.+)/)?.[1] || '', arxiv: arxiv || id.match(/^arxiv:(.+)/)?.[1] || '', head: String(head).slice(0, 12000), meta, url: p.formats.pdf?.url || p.formats.html?.url || '' };
  const { until, auto = [] } = p.scan || {};
  const isOf = (kinds) => (x) => kinds.includes(x.id.split(':')[0]);
  const venueDue = (again || until === undefined || (until && until < Date.now())) && Boolean(paper.title || paper.doi || paper.arxiv);
  const openDue = open && (again || p.scan?.open !== OPEN_RULES);
  if (!venueDue && !openDue && !again) return null;
  const found = [];
  const kinds = [];
  const scan = {};
  const result = { venue: false, failed: false };
  if (venueDue) {
    const { venue, sure, preprint } = await findVenue(paper);
    result.failed = !sure && !preprint;
    // 有的论文库没查成，只好先当预印本：以前查到过发表信息的，以前的更准
    const known = !misdated(p) && [...(p.labels || []), ...auto].some((x) => isOf(PLACE)(x) && x.id !== 'venue:arxiv');
    if (venue && !(result.failed && known && venue.id === 'venue:arxiv')) {
      result.venue = true;
      result.failed = false;
      kinds.push(...PLACE);
      found.push(...placeLabels(venue));
    } else if (again && !misdated(p) && auto.some(isOf(PLACE))) {
      kinds.push(...PLACE);
      found.push(...auto.filter(isOf(PLACE)));
      result.restored = true;
    }
    // 预印本一个月后再看有没有发表；没查成的一小时后再查（多半是论文库限流）
    scan.until = sure || (!result.venue && until === 0) ? 0 : Date.now() + (preprint ? 720 : 1) * HOUR;
  }
  if (openDue) {
    kinds.push(...OPEN);
    found.push(...openLabels(open));
    scan.open = open.rough ? 0 : OPEN_RULES;
  } else if (again) {
    // 论文没开着，读不到原文：从原文里认出来过的照旧，没有根据的去掉，下次打开时再看原文
    kinds.push(...OPEN);
    if (p.scan?.open === OPEN_RULES) found.push(...auto.filter(isOf(OPEN)));
    else {
      const seen = await openInSaved(id);
      const old = (p.labels || []).filter((x) => isOf(OPEN)(x) && !x.own && (x.url || (x.id === 'dataset' && seen.data)));
      found.push(...old, ...openLabels({ code: seen.code, data: typeof seen.data === 'string' && seen.data }).filter((x) => !old.some((o) => o.id === x.id)));
      scan.open = 0;
    }
  }
  await library.addAuto(id, found, kinds, scan, again);
  return result;
}

/** 记下作者。onCover 是论文上写着的名字，论文库没有收录时用 */
async function saveAuthors(id, onCover = []) {
  const p = await library.findPaper(id);
  if (!p || p.authorCount) return;
  const people = await peopleOf(cleanRef({ title: p.title, raw: p.title, doi: id.match(/^doi:(.+)/)?.[1] || '', arxiv: id.match(/^arxiv:(.+)/)?.[1] || '' })).catch(() => []);
  await library.setAuthors(id, people.length ? people.map((x) => x.name) : onCover);
}

let tidying = false;
const tidied = new Set(); // 这次开着 Chrome 已经试过的，查不到也不再反复查
/** 打开知识库时在后台补：到了时间该重查发表信息的、还没有作者的。一次最多十来篇，慢慢查，不挤占论文库。返回还剩几篇 */
async function tidyUp() {
  if (tidying) return 0;
  tidying = true;
  try {
    const due = (p) => misdated(p) || (p.scan?.until && p.scan.until < Date.now());
    const list = (await library.listPapers()).filter((p) => p.title && !tidied.has(p.id) && (due(p) || (!p.authorCount && /^(arxiv|doi):/.test(p.id))));
    for (const p of list.slice(0, 12)) {
      tidied.add(p.id);
      if (due(p)) await labelPaper(p.id, {}, misdated(p)).catch(() => {});
      await saveAuthors(p.id).catch(() => {});
      await new Promise((r) => setTimeout(r, 1200));
    }
    return Math.max(0, list.length - 12);
  } finally {
    tidying = false;
  }
}

const asked = new Set(); // 这次开着 Chrome 已经问过 Crossref、没有参考文献的
const stuck = new Set(); // 这次查的时候出错的论文，先跳过，免得卡住后面的
let filling = null;
/**
 * 给还没有参考文献的论文补上，每次做一小步，知识库开着就接着叫。先问 Crossref，没有的再问 OpenAlex；
 * 最后把只知道 DOI 的换成标题。返回 { left: 还要做几步, failed: 论文库连不上 }
 */
const fillRefs = () => (filling ??= fillStep().catch(() => ({ left: 0, failed: true })).finally(() => (filling = null)));

async function fillStep() {
  const papers = (await library.listPapers()).filter((p) => p.title);
  const [sources, titles] = [await library.readSources(papers.map((p) => p.id)), await library.readTitles()];
  const doiIn = (p) => p.id.match(/^doi:(.+)/)?.[1] || p.doi || '';
  const none = papers.filter((p) => !library.refCount(sources[p.id]) && !(sources[p.id].until > Date.now()) && !stuck.has(p.id));
  const count = new Map();
  for (const g of Object.values(sources)) for (const d of g.dois || []) count.set(d, (count.get(d) || 0) + 1);
  const mine = new Set(papers.flatMap((p) => [doiIn(p), p.id.startsWith('arxiv:') ? arxivDoi(p.id.slice(6)) : ''])); // 文献库里有的，不用查标题
  const often = (list) => list.sort((a, b) => count.get(b) - count.get(a));
  const nameless = often([...count.keys()].filter((d) => titles[d] === undefined && !mine.has(d)));
  const authorless = often([...count.keys()].filter((d) => count.get(d) > 1 && /^\d*\|\|/.test(titles[d] || '') && !mine.has(d)));
  const first = none.filter((p) => doiIn(p) && !asked.has(doiIn(p)));
  const hot = nameless.filter((d) => count.get(d) > 1).slice(0, 50); // 两篇以上都引用的先查，“值得补充”早点能看
  const left = Math.ceil(first.length / 20) + Math.ceil((none.length - first.length) / 5) + Math.ceil(nameless.length / 100) + Math.ceil(authorless.length / 50);

  if (first.length) {
    const batch = first.slice(0, 20);
    const got = await fromCrossref(batch.map(doiIn));
    batch.forEach((p) => asked.add(doiIn(p)));
    await library.saveRefs(batch.filter((p) => got[doiIn(p)]).map((p) => ({ id: p.id, from: 'crossref', list: got[doiIn(p)] })));
  } else if (hot.length) {
    await library.saveTitles(await titlesOf(hot, true));
  } else if (none.length) {
    const found = [];
    const one = async (p) => {
      const arxiv = p.id.match(/^arxiv:(.+)/)?.[1];
      const doi = doiIn(p);
      let list = arxiv ? await fromOpenAlex(arxivDoi(arxiv)) : [];
      if (!list.length && doi) list = await fromOpenAlex(doi);
      if (list.length) return { id: p.id, from: 'openalex', list };
      const other = doi ? '' : bareDoi(await doiOf(p.title));
      if (other && !asked.has(other)) return { id: p.id, doi: other }; // 找到了 DOI，下一步去问 Crossref
      list = doi || arxiv ? [] : await searchOpenAlex(p.title).catch((e) => (e.code === 'budget' ? null : Promise.reject(e)));
      return list?.length ? { id: p.id, from: 'openalex', list } : { id: p.id, until: Date.now() + (list ? 720 : 24) * HOUR }; // 没有的一个月后再查，额度不够的明天再查
    };
    const batch = none.slice(0, 5);
    for (const p of batch) await one(p).then((r) => found.push(r), () => stuck.add(p.id));
    if (!found.length) throw new Error('offline');
    await library.saveRefs(found);
  } else if (nameless.length) {
    await library.saveTitles(await titlesOf(nameless.slice(0, 100)));
  } else if (authorless.length) {
    const batch = authorless.slice(0, 50);
    const got = await titlesOf(batch, true);
    const old = (d) => titles[d].split('|');
    await library.saveTitles(Object.fromEntries(batch.map((d) => [d, { title: got[d]?.title || old(d).slice(2).join('|'), year: got[d]?.year || old(d)[0], author: got[d]?.author || '-' }])));
  }
  return { left: Math.max(0, left - 1) || (none.length || nameless.length || authorless.length ? 1 : 0) };
}

/** 几篇论文的 BibTeX */
async function bibtexOf({ ids }) {
  const own = await describedLabels();
  const out = [];
  for (const id of ids.slice(0, 200)) {
    const p = await library.findPaper(id);
    if (!p) continue;
    const at = p.labels?.find((l) => l.id.startsWith('venue:')) || p.scan?.auto?.find((l) => l.id.startsWith('venue:'));
    const yy = at?.text?.match(/(\d\d)$/)?.[1] || (p.year ? String(p.year).slice(-2) : id.match(/^arxiv:(\d\d)\d\d\./)?.[1]);
    // 研讨会这类写着“ W”的，发表处不能写成主会
    out.push(await bibtex(p, { venue: at && !/[A-Z]/i.test(at.text || '') ? own.find((l) => l.id === at.id)?.name || '' : '', year: yy ? (yy > 60 ? 1900 : 2000) + Number(yy) : '' }));
  }
  return out.join('\n\n');
}

/** 知识库“该读什么”里的一篇，只知道标题：先查到它是哪篇，再放进文献库 */
async function addByTitle({ title, doi = '', folder }, sender) {
  const arxiv = doi.match(/^10\.48550\/arxiv\.(.+)/i)?.[1] || '';
  const got = await paperInfo(cleanRef({ title, raw: title, doi: arxiv ? '' : doi, arxiv })).catch(() => null);
  const info = got?.info || got || {};
  return addRef({ paper: { title: info.title || title, doi: info.doi || (arxiv ? '' : doi), arxiv: info.arxiv || arxiv, pdf: info.pdf || '', url: info.url || '' }, folder, abstract: info.abstract }, sender);
}

/** 从存下的译文里找代码和数据集。译文不如原文可靠，网址找得到的才算数 */
async function openInSaved(id) {
  const [keys, sources] = [await library.readKeys(id), await library.readSources([id])];
  const saved = await chrome.storage.local.get(Object.values(keys.t).flat());
  const text = [sources[id].abs || '', ...Object.values(saved)].filter((t) => typeof t === 'string').join('\n').replace(/<\/?[xg]\d+\/?>/g, ' ');
  return globalThis.PT.findOpen({ text });
}

// ---------- 引用页：把被引论文加进文献库 ----------

const webUrl = (u) => (/^https?:\/\//i.test(u) ? u : '');
/** 页面传来的被引论文 → 文献库认得的样子。url 是 PDF，page 是论文主页；连主页都没有就给搜索页 */
/** 文献库里这篇的 PDF 下载不了时，找找别处有没有，以及论文自己的网页 */
async function otherPdfs({ url }) {
  const p = (await library.listPapers()).find((x) => x.formats.pdf?.url === url);
  if (!p) return { urls: [], home: '' };
  const doi = p.id.startsWith('doi:') ? p.id.slice(4) : '';
  const arxiv = p.id.startsWith('arxiv:') ? p.id.slice(6) : '';
  const urls = await pdfsOf({ title: p.title, raw: p.title, authors: '', year: '', url: '', doi, arxiv });
  return { urls: urls.filter((u) => u !== url).slice(0, 4), home: doi ? `https://doi.org/${doi}` : arxiv ? `https://arxiv.org/abs/${arxiv}` : '' };
}

function citedPaper(paper) {
  const { title = '', doi = '', arxiv = '', pdf = '', url = '' } = clip(paper, 1000);
  const ax = /^(\d{4}\.\d{4,5}|[a-z-]+(\.[A-Z]{2})?\/\d{7})$/.test(arxiv) ? arxiv : '';
  const home = doi ? `https://doi.org/${doi}` : webUrl(url);
  return { title, doi, arxiv: ax, url: ax ? `https://arxiv.org/pdf/${ax}` : webUrl(pdf), home, page: home || `https://scholar.google.com/scholar?q=${encodeURIComponent(title.slice(0, 200))}` };
}

/** 发表处的名字 → 和文献库里一样的标签。只查插件自带的表，不联网 */
async function venueLabels(name, year) {
  const { autoLabels } = await getSettings();
  const own = await describedLabels();
  const yy = /^\d{4}$/.test(year) ? `'${year.slice(-2)}` : '';
  const { venue, side } = (/arxiv/i.test(name) ? { venue: { abbr: 'arXiv' }, side: '' } : matchVenue(name)) || {};
  if (!venue) return [];
  const rank = (kind, title, value) => (value && !side ? [{ kind, id: `${kind}:${value.toLowerCase()}`, name: `${title} ${value}`, color: RANK_COLORS[`${kind}:${value.toLowerCase()}`] }] : []);
  return [...rank('ccf', 'CCF', venue.ccf), ...rank('core', 'CORE', venue.core), { kind: 'venue', id: `venue:${venue.abbr.toLowerCase().replace(/[^a-z0-9]/g, '')}`, name: `${venue.abbr}${side}${yy}`, color: venueColor(venue.abbr), full: venue.full || '' }]
    .filter((l) => autoLabels[l.kind] !== false).map((l) => ({ name: l.name, full: l.full || '', color: own.find((x) => x.id === l.id)?.color || l.color }));
}

async function refState({ paper, venue = '', year = '' }) {
  const cited = citedPaper(paper);
  const folders = library.folderTree(await library.listFolders());
  const p = await library.savedPaper(cited);
  const at = p ? library.homesOf(p, folders) : [];
  return {
    can: Boolean(cited.title),
    opens: cited.url ? 'pdf' : cited.home ? 'page' : 'search',
    saved: p && { id: p.id, title: p.title, folder: at[0] || '', path: at.map((id) => folders.find((f) => f.id === id).path).join(T('、')), done: Math.max(...Object.values(p.formats).map((f) => f.done || 0)) },
    folders: folders.map(({ id, name, parent }) => ({ id, name, parent })),
    lastFolder: (await getSettings()).lastFolder,
    labels: await venueLabels(String(venue), String(year)),
  };
}

/** 只登记，不翻译。发表信息和级别照常查好，标签就有了 */
async function addRef({ paper, folder, abstract }, sender) {
  const cited = citedPaper(paper);
  if (!cited.title) throw new Error(T`这条参考文献没有认出标题`);
  await saveSettings({ lastFolder: folder || '' });
  const id = await library.addUntranslated(cited, folder);
  if (typeof abstract === 'string' && abstract) await library.saveSource(id, { abs: abstract });
  const tell = () => sender.tab && chrome.tabs.sendMessage(sender.tab.id, { type: 'pt-library' }).catch(() => {});
  tell();
  labelPaper(id, cited).then((done) => done && tell(), () => {}).then(() => saveAuthors(id)).catch(() => {});
  return { id };
}

/** 以前译过、还没有标签的论文：发表信息查论文库，代码和数据集先从存下的译文里找，下次打开时再看原文 */
async function labelOld(id) {
  const { code, data } = await openInSaved(id);
  return labelPaper(id, { open: { code, data: typeof data === 'string' && data, rough: true } });
}

/** 重新生成一篇的自动标签。signals 是正在读的这篇从页面里找到的线索；没有就只按标题查 */
async function relabel({ id, signals }) {
  const got = await labelPaper(id, signals, true);
  if (!got) throw new Error(T`文献库里没有这篇论文了`);
  return got;
}

// ---------- 备份 ----------

const syncNow = () => cloud.sync((ids) => library.removePapers(ids));

// 论文库有改动就过几秒备份一次；没有改动不碰文件
let syncTimer;
chrome.storage.local.onChanged.addListener((c) => {
  if (!c.library && !c.folders && !c.labels && !c.layoutMod) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => (await cloud.dirty()) && syncNow().catch(() => {}), 5000);
});
chrome.runtime.onStartup.addListener(() => syncNow().catch(() => {}));

// ---------- 被引论文的信息 ----------

// 同一篇在不同论文的参考文献里写法不同，标题最稳定
const refName = ({ title, refTitle = title, doi, arxiv, raw }) => {
  const t = library.titleKey(refTitle);
  return t.length >= 12 ? t : doi || arxiv || library.titleKey(raw);
};

const HOUR = 3600e3;
const lookups = new Map(); // 正在查的，同一篇同时只查一次

/** 有论文库没查成又什么都没有，不能说“没有查到” */
function told({ info, unsure }) {
  if (!info && unsure) throw new Error(T`论文库暂时查不了，稍后再试`);
  return info;
}

async function paperInfo(ref, paper) {
  const name = refName(ref);
  if (!name) return null;
  const key = await refKeyFor(name);
  const saved = await read(key);
  if (saved?.at && (!saved.until || saved.until > Date.now())) {
    if (paper) library.addExtra(paper, key, JSON.stringify(saved).length);
    return told(saved);
  }
  if (!lookups.has(key)) {
    const job = lookupPaper(ref).then(async ({ info, sure }) => {
      // 查全了就一直用；没查到过 30 天再试，有论文库没查成过一天再试
      const until = sure ? (info ? 0 : Date.now() + 720 * HOUR) : Date.now() + (info ? 24 : 1) * HOUR;
      const next = await library.updateRef(key, (old) => ({ info: info || old.info || null, at: Date.now(), until, unsure: !sure }));
      if (paper) library.addExtra(paper, key, JSON.stringify(next).length);
      return told(next);
    });
    lookups.set(key, job);
    // 全都没查成（多半是断网或限流）：一分钟内不再重复请求
    job.then(() => lookups.delete(key), () => setTimeout(() => lookups.delete(key), 60000));
  }
  return lookups.get(key);
}

// ---------- 作者 ----------

// 名单跟着论文存；查到的作者单独存一条，30 天后再更新
async function peopleOf(ref, paper) {
  const key = await refKeyFor(refName(ref));
  const saved = await read(key);
  if (saved?.people?.length) return saved.people;
  const { people, partial } = await authorsOf(ref);
  if (people.length && !partial) {
    const next = await library.updateRef(key, () => ({ people }));
    if (paper) library.addExtra(paper, key, JSON.stringify(next).length);
  }
  return people;
}

async function lookupAuthor(name, ref, paper) {
  const person = pick(await peopleOf(ref, paper).catch(() => []), name) || { name, id: '', orcid: '', at: '' };
  const key = await refKeyFor(`author|${person.id || person.name}`);
  const saved = await read(key);
  if (saved && saved.at > Date.now() - (saved.info.partial ? 1 : 720) * HOUR) return saved.info;
  const info = await authorInfo(person);
  const next = await library.updateRef(key, () => ({ info, at: Date.now() }));
  if (paper) library.addExtra(paper, key, JSON.stringify(next).length);
  return info;
}

// ---------- 设置页和页面脚本用到的小接口 ----------

const cleanRef = (ref) => ({ raw: '', authors: '', title: '', year: '', doi: '', arxiv: '', url: '', ...clip(ref, 1000) });

const NAMES = { claude: 'Claude Code', codex: 'ChatGPT', agy: 'Antigravity' };
const claudeModels = () => [{ id: 'haiku', name: T`Haiku（最快，最省）` }, { id: 'sonnet', name: T`Sonnet（均衡）` }, { id: 'opus', name: T`Opus（质量最好，较慢）` }];

/** 工具栏里选模型用。check 为假时直接给上次查到的，马上能显示 */
async function modelList(check) {
  const s = await getSettings();
  const { localModels: known = {} } = await chrome.storage.session.get('localModels');
  if (check) {
    await Promise.all(LOCAL.map(async (p) => {
      if (known[p]?.at > Date.now() - 300000 && known[p].state === 'ready') return;
      const r = await localStatus(p, true).then((x) => ({ state: !x.installed && !x.path ? 'install' : x.loggedIn ? 'ready' : 'login', models: x.models || [] }), (e) => ({ state: e.code === 'no-host' ? 'host' : 'error', models: [] }));
      known[p] = { ...r, at: Date.now() };
    }));
    await chrome.storage.session.set({ localModels: known });
  }
  const own = (p) => [{ id: 'default', name: p === 'agy' ? T`推荐（最省 token）` : T`默认模型` }, ...(known[p]?.models || [])];
  const withChosen = (list, id) => (list.some((m) => m.id === id) ? list : [...list, { id, name: id }]);
  const chosen = { claude: s.claudeModel, codex: s.codexModel || 'default', agy: s.agyModel || 'default' };
  return {
    provider: s.provider, model: activeModel(s),
    groups: [
      ...LOCAL.map((p) => ({ provider: p, name: NAMES[p], state: known[p]?.state || (p === s.provider ? 'ready' : 'checking'), models: withChosen(p === 'claude' ? claudeModels() : own(p), chosen[p]) })),
      { provider: 'openai', name: T`OpenAI 兼容接口`, state: isConfigured({ ...s, provider: 'openai' }) && s.apiKey + s.baseUrl.match(/localhost|127\.0\.0\.1/) ? 'ready' : 'setup', models: s.model ? [{ id: s.model, name: s.model }] : [] },
    ],
  };
}

async function setModel({ provider, model }) {
  const s = await getSettings();
  if (!/^[\w.:/@ -]{1,80}$/.test(model)) throw new Error(T`模型名不对`);
  if (provider === 'claude' && claudeModels().some((m) => m.id === model)) await saveSettings({ provider, claudeModel: model });
  else if (provider === 'codex' || provider === 'agy') await saveSettings({ provider, [`${provider}Model`]: model === 'default' ? '' : model });
  else if (provider === 'openai' && model === s.model) await saveSettings({ provider });
  else throw new Error(T`没有这个模型`);
  return api.config();
}

const api = {
  models: ({ check }) => modelList(check),
  setModel,
  async setFont({ font }) {
    await saveSettings({ pdfFont: font === 'sans' ? 'sans' : 'serif' });
  },
  async config() {
    const s = await getSettings();
    // Codex 和 Antigravity 并发高了会被限流，条款也不鼓励大量并发
    const concurrency = ['codex', 'agy'].includes(s.provider) ? Math.min(2, s.concurrency) : s.concurrency;
    return { concurrency, range: s.range, provider: s.provider, model: activeModel(s), lang: s.lang, pdfFont: s.pdfFont, library: s.library === 'open', libraryWidth: s.libraryWidth, build: globalThis.PT_BUILD, stale: await isStale() };
  },
  openOptions: ({ section }, sender) => openOptions(sender.tab, section),
  clearSpend: () => spend.clearSpend(),
  checkOpenAlexKey: () => checkOpenAlexKey(),
  setRange: ({ range }) => saveSettings({ range: range === 'all' ? 'all' : 'seen' }),
  async setLibraryWidth({ width }) {
    await saveSettings({ libraryWidth: Math.max(180, Math.min(560, Math.round(width))) });
  },
  async setLibrary({ open }) {
    await saveSettings({ library: open ? 'open' : 'closed' });
  },
  paper: ({ ref, paper }) => paperInfo(cleanRef(ref), paper),
  authors: async ({ ref, paper }) => (await peopleOf(cleanRef(ref), paper)).map((p) => p.name),
  author: ({ name, ref, paper }) => lookupAuthor(String(name).slice(0, 120), cleanRef(ref), paper),
  library: async () => ({ papers: await library.listPapers(), recent: await library.listRecent(), folders: library.folderTree(await library.listFolders()), labels: await describedLabels(), kinds: (await getSettings()).autoLabels, looseFolded: (await getSettings()).looseFolded, lastFolder: (await getSettings()).lastFolder, bytes: (await library.totalBytes()) + (await filesSize()) }),
  async openKb(_, sender) {
    // 记下从哪篇论文过来的，知识库里给“返回论文”
    if (sender.tab && !sender.url.startsWith(chrome.runtime.getURL('options/')) && !sender.url.startsWith(KB)) await chrome.storage.session.set({ back: { tab: sender.tab.id, url: sender.tab.url, title: sender.tab.title } });
    await openKb();
  },
  /** 设置页的“返回”：回到打开它的那一页；那一页已经关了，就回最近的论文或知识库 */
  async leaveOptions(_, sender) {
    const { optionsFrom } = await chrome.storage.session.get('optionsFrom');
    const tab = optionsFrom && await chrome.tabs.get(optionsFrom).catch(() => null);
    if (tab) {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    } else if ((await library.listPapers()).length) await api.backToPaper();
    else await openKb();
    await chrome.storage.session.remove('optionsFrom');
    if (sender.tab) await chrome.tabs.remove(sender.tab.id);
  },
  /** 回到刚才那篇论文：标签页还在就切过去，不在就重新打开；没有记录时打开最近看过的 */
  async backToPaper() {
    const { back } = await chrome.storage.session.get('back');
    const tab = back && await chrome.tabs.get(back.tab).catch(() => null);
    if (tab && tab.url === back.url) {
      await chrome.tabs.update(tab.id, { active: true });
      return void await chrome.windows.update(tab.windowId, { focused: true });
    }
    if (back?.url.startsWith(VIEWER)) return void await chrome.tabs.create({ url: back.url });
    const papers = await library.listPapers();
    const p = papers.find((x) => back && Object.values(x.formats).some((f) => f.url === back.url.split('#')[0])) || papers.sort((a, b) => b.at - a.at)[0];
    if (p) await openFromLibrary({ id: p.id, format: back ? 'html' : undefined }, { url: KB });
  },
  async translateTab({ id }) {
    const tab = await chrome.tabs.get(id);
    await chrome.tabs.update(id, { active: true });
    await run(tab, true);
  },
  addFolder: ({ name, parent }) => library.addFolder(name, parent),
  renameFolder: ({ id, name }) => library.renameFolder(id, name),
  async removeFolder({ id, all }) {
    if (!all) return library.removeFolder(id);
    const ids = await library.removeFolderAll(id);
    await cloud.forget(ids);
    return ids.length;
  },
  foldFolder: ({ id, folded }) => (id ? library.foldFolder(id, folded) : saveSettings({ looseFolded: folded })),
  setFolder: ({ ids, folder, from, add }) => library.setFolder(ids, folder, { from, add }),
  putBack: ({ places }) => library.putBack(places),
  movePaper: ({ id, folder, before, from }) => library.movePaper(id, folder, before, from),
  moveFolder: ({ id, parent, before }) => library.moveFolder(id, parent, before),
  setTags: ({ id, tags }) => library.setTags(id, tags),
  setNotes: ({ id, notes }) => library.setNotes(id, String(notes)),
  getNotes: async ({ id }) => ({ notes: (await library.readSources([id]))[id].notes || '', kept: Boolean((await library.readLibrary())[id]) }),
  bibtex: bibtexOf,
  addByTitle,
  tidyUp: () => tidyUp(),
  fillRefs: () => fillRefs(),
  async setKbWidth({ width }) {
    await saveSettings({ kbWidth: Math.max(180, Math.min(420, Math.round(width))) });
  },
  assignPapers: () => assignPapers(),
  extractConcepts: ({ ids }) => extractConcepts(ids),
  labels: () => describedLabels(),
  async saveLabels({ labels, kinds, paper }) {
    const autos = (await describedLabels()).filter((l) => !l.id.startsWith('u:'));
    // 写了年份的（SIGIR'23）算用户自己的标签；没写年份、又和已有的自动标签同名的，并过去
    const twin = (name) => (globalThis.PT.readLabel(name).year ? '' : autos.find((l) => globalThis.PT.labelNames(l).some((n) => globalThis.PT.sameLabel(name, n)))?.id || '');
    const made = await library.saveLabels(labels, { twin, paper });
    await saveSettings({ autoLabels: { ...(await getSettings()).autoLabels, ...Object.fromEntries(Object.entries(kinds || {}).map(([k, v]) => [k, Boolean(v)])) } });
    return made;
  },
  setPaperLabel: ({ paper, id, on }) => library.setPaperLabel(paper, id, on),
  labelOld: ({ id }) => labelOld(id),
  async keepPaper({ id, folder }) {
    await saveSettings({ lastFolder: folder }); // 下次添加时先选中它
    return library.keepPaper(id, folder);
  },
  forgetRecent: ({ ids }) => library.forgetRecent(ids),
  relabel,
  /** 从别处点了 Code、Dataset，论文打开后来取要跳到哪里 */
  async takeSpot({ id }) {
    const { spot } = await chrome.storage.session.get('spot');
    if (!spot || spot.paper !== id) return null;
    await chrome.storage.session.remove('spot');
    return Date.now() - spot.at < 120000 ? spot : null;
  },
  async removePapers({ ids }) {
    await library.removePapers(ids);
    await cloud.forget(ids);
  },
  /** 回收站：本机删的，加上备份里有、本机没有的。error 是云盘那边读不到时的原因 */
  async trash() {
    const here = Object.values(await library.readTrash()).map((p) => ({ id: p.id, title: p.title || p.name, gone: p.gone, size: p.size }));
    const there = await cloud.listDeleted().catch((e) => ({ error: e.message }));
    return { items: [...here, ...(there.error ? [] : there)].sort((a, b) => b.gone - a.gone), error: there.error || '' };
  },
  async restorePapers({ ids }) {
    const trash = await library.readTrash();
    await library.restorePapers(ids.filter((id) => trash[id]));
    const rest = ids.filter((id) => !trash[id]);
    if (rest.length) await cloud.restoreDeleted((await cloud.listDeleted()).filter((x) => rest.includes(x.id)).map((x) => x.file));
  },
  async purgePapers({ ids }) {
    if (await cloud.waiting()) await syncNow(); // 刚删的还没挪进备份的回收站，先挪
    const trash = await library.readTrash();
    const there = await cloud.listDeleted().catch(() => []);
    await removeFiles(ids.map((id) => trash[id]?.formats.pdf?.url).filter(Boolean));
    await library.purgePapers(ids);
    await cloud.purgeDeleted(ids.map((id) => ({ id, file: there.find((x) => x.id === id)?.file })));
  },
  openPaper: openFromLibrary,
  refState,
  addRef,
  otherPdfs,
  pdfFromTab,
  restart: (_, sender) => startOnPage(sender.tab.id, 'fresh'),
  async usage() {
    const u = await library.usage();
    return { ...u, bytes: u.bytes + (await filesSize()) };
  },
  removeStray: () => library.removeStray(),
  async removeAll() {
    await removeAllFiles();
    await library.removeAll();
    await cloud.detach();
  },
  async localStatus({ provider, models }) {
    const s = await localStatus(provider, models);
    const outdated = (s.version || 1) < NEED;
    if (outdated) restartHost(); // 用户可能正在更新它
    return { ...s, outdated };
  },
  setupLocal: ({ provider, action }) => setupLocal(provider, action),
  async loginLocal({ provider }) {
    await chrome.storage.session.remove('signIn');
    await loginLocal(provider, (url) => chrome.storage.session.set({ signIn: { provider, url } }));
    await chrome.storage.session.remove(['signIn', 'localModels']);
  },
  async logoutLocal({ provider }) {
    await logoutLocal(provider);
    await chrome.storage.session.remove('localModels'); // 工具栏里的模型菜单下次重新检测
  },
  cloud: () => cloud.cloudState(),
  cloudPlaces: async () => (await cloudCall('places')).places,
  cloudPick: async () => (await cloudCall('pick')).path,
  async cloudConnect({ root, name }) {
    await cloudCall('scan', { root }); // 先确认能读写，再记下来
    await cloud.connect(root, name);
    return syncNow();
  },
  cloudSync: () => syncNow(),
  async cloudRestore() {
    await cloud.readAll();
    return syncNow();
  },
  cloudReveal: async () => cloudCall('reveal', { root: (await cloud.cloudState()).root }),
  cloudDisconnect: () => cloud.disconnect(),
  async exportPaper({ id }) {
    const p = (await library.readLibrary())[id];
    const tree = library.folderTree(await library.listFolders());
    return { name: fileName(p), text: await paperMarkdown(p, { labels: await describedLabels(), path: library.homesOf(p, tree).map((x) => tree.find((f) => f.id === x).path).join('; ') }) };
  },
  /** 看看 Zotero 里有什么，先不加 */
  async zoteroLook() {
    const got = await readZotero(library.titleKey);
    return { folders: got.folders.length, papers: got.papers.length, twins: got.twins, skipped: got.skipped, saved: await library.countSaved(got.papers) };
  },
  /** 把 Zotero 里的文件夹和论文信息加进文献库，现有的都不动。会议和级别按 Zotero 里写的名字先贴上，不联网 */
  async zoteroAdd() {
    const { folders, papers } = await readZotero(library.titleKey);
    const now = Date.now();
    const list = papers.map((p) => {
      const at = venueOf({ url: p.url, names: p.venues, year: p.year }) || (p.arxiv && p.venues.every((n) => /arxiv/i.test(n)) ? { id: 'venue:arxiv', name: 'arXiv', year: 2000 + Number(p.arxiv.match(/^\d\d/)?.[0] ?? NaN) || p.year } : null);
      const open = p.arxiv ? { pdf: `https://arxiv.org/pdf/${p.arxiv}` } : /^https?:[^?#]+\.pdf$/i.test(p.url) ? { pdf: p.url } : { page: p.doi ? `https://doi.org/${p.doi}` : p.url || `https://scholar.google.com/scholar?q=${encodeURIComponent(p.title.slice(0, 200))}` };
      return {
        ...p, formats: Object.fromEntries(Object.entries(open).map(([k, url]) => [k, { url, done: 0, total: 0, at: 0 }])),
        labels: at ? placeLabels(at) : [], until: at && at.id !== 'venue:arxiv' ? 0 : now, // 没认出来的、只知道在 arXiv 上的，打开知识库时在后台慢慢查
      };
    });
    const done = await library.addMany(folders, list);
    syncNow().catch(() => {});
    return done;
  },
  zoteroUndo: ({ done }) => library.undoMany(done),
  /** 导入，整个换掉文献库。译文等内容设置页已经写好，这里只收索引 */
  async importAll({ papers, layout }) {
    const { binned, ...count } = await cloud.replaceAll(papers, layout);
    syncNow().catch(() => {});
    return { ...count, binned: binned.length };
  },
  async listModels({ settings }) {
    return listModels(settings);
  },
  async test() {
    const settings = await getSettings();
    if (!isConfigured(settings)) throw new LlmError(T`先选好模型再测试`);
    const out = [];
    const t0 = Date.now();
    const sample = [{ id: 1, text: 'Tail latency dominates the performance of synchronous pretraining jobs.' }];
    const parser = new SegmentParser(sample, (id, text) => out.push(text));
    await metered({
      settings,
      tag: { kind: 'test' },
      system: systemPrompt({ lang: settings.lang }),
      user: userPrompt(sample),
      onText: (t) => parser.push(t),
    });
    parser.end(true);
    if (!out.length) throw new LlmError(T`模型有回应，但没有按约定的格式输出译文，换一个模型试试`);
    return { text: out[0], ms: Date.now() - t0 };
  },
};

const FOR_PAGES = new Set(['config', 'models', 'setModel', 'openOptions', 'setRange', 'setLibrary', 'paper', 'authors', 'author', 'library', 'removePapers', 'restorePapers', 'openPaper', 'refState', 'addRef', 'restart',
  'openKb', 'assignPapers', 'saveLabels', 'setPaperLabel', 'labelOld', 'relabel', 'setNotes', 'getNotes', 'bibtex', 'keepPaper', 'forgetRecent', 'takeSpot', 'exportPaper', 'setLibraryWidth', 'addFolder', 'renameFolder', 'removeFolder', 'foldFolder', 'setFolder', 'putBack', 'movePaper', 'moveFolder']);

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const fn = Object.hasOwn(api, msg?.api) && api[msg.api];
  if (!fn) return;
  // 网页里的内容脚本只能用这几个接口，其余只对插件自己的页面开放。
  const internal = sender.url?.startsWith(chrome.runtime.getURL(''));
  if (!internal && !FOR_PAGES.has(msg.api)) return;
  speaking.then(() => fn(msg, sender)).then(
    (value) => reply({ ok: true, value }),
    (e) => reply({ ok: false, message: e.message || String(e), code: e.code }),
  );
  return true;
});
