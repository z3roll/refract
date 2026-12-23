// 每次发布时和 manifest.json 的 version 一起改。
// 页面脚本每次都从磁盘读取，后台要重新加载插件才会更新；两边的值不一样，说明后台还是旧的。
globalThis.PT_BUILD = '1.3.2';
// 后台还是旧版时，它注入网页的文件不全（没有 i18n.js），先垫一个只显示中文的，免得直接出错
globalThis.T ??= Object.assign((parts, ...args) => (typeof parts === 'string' ? parts : String.raw({ raw: parts }, ...args)).replace(/\{(\d+)\}/g, (m, i) => args[i] ?? m), { locale: () => 'zh-CN', place: (x) => x });
