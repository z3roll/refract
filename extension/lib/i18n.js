// 界面语言。源码里直接写简体中文：T`已译完 ${n} 段`，或 T('设置')；
// 繁体和英语在 words-tw.js、words-en.js 里按这句中文查，查不到就显示中文。
(() => {
  const g = globalThis;
  const LANGS = ['zh-CN', 'zh-TW', 'en'];
  // 英文词条都按复数写，数目是 1 时去掉 s
  const ONE = /(?<![\d.,\w])1 ((?:more |shared )?(?:paper|subfolder|folder|venue|call|day|reference|citation|segment|model|time|second))s\b/g;
  const own = /-extension:$/.test(g.location?.protocol) && g.document; // 插件自己的页面
  const resolve = (v) => {
    if (LANGS.includes(v)) return v;
    const ui = chrome.i18n.getUILanguage();
    return /^zh/i.test(ui) ? (/tw|hk|mo|hant/i.test(ui) ? 'zh-TW' : 'zh-CN') : 'en';
  };
  // 页面要马上知道语言，所以另存一份在 localStorage；网页里由后台注入 PT_LANG
  let lang = g.PT_LANG || resolve(own ? localStorage.getItem('ui') : 'auto');

  const T = (parts, ...args) => {
    const key = typeof parts === 'string' ? parts : parts.reduce((s, p, i) => `${s}${i ? `{${i - 1}}` : ''}${p}`, '');
    const text = g.PT_WORDS?.[lang]?.[key] ?? key;
    if (!args.length) return text;
    const full = text.replace(/\{(\d+)\}/g, (_, i) => args[i] ?? '');
    return lang === 'en' && args.some((a) => String(a) === '1') ? full.replace(ONE, '1 $1') : full;
  };
  T.locale = () => lang;
  T.resolve = resolve;
  /** 云盘的名字里有中文括号 */
  T.place = (s) => (lang === 'en' ? T(s).replace(/（/g, ' (').replace(/）/g, ')') : T(s));
  T.set = (v) => (lang = resolve(v));
  g.T = T;

  if (!own) return;
  T.use = (v) => {
    localStorage.setItem('ui', v);
    location.reload();
  };
  // 别的页面里换了语言，这里跟着换
  addEventListener('storage', (e) => e.key === 'ui' && location.reload());
  chrome.storage.local.get('settings').then(({ settings }) => {
    const v = settings?.ui || 'auto';
    if (v !== (localStorage.getItem('ui') || 'auto')) T.use(v);
  });
  document.documentElement.lang = lang;
  if (lang === 'zh-CN') return;
  const walker = document.createTreeWalker(document, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) {
      const text = n.data.replace(/\s+/g, ' ').trim();
      if (text && !n.parentElement.closest('[data-raw], script, style')) n.data = n.data.replace(/\S[\s\S]*\S|\S/, () => T(text));
    } else for (const a of ['title', 'aria-label', 'placeholder']) if (n.hasAttribute(a)) n.setAttribute(a, T(n.getAttribute(a)));
  }
})();
