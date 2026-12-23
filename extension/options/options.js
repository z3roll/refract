import { getSettings, saveSettings, isConfigured, LOCAL } from '../lib/settings.js';
import { exportAll, readExport } from '../lib/export.js';
import { readLibrary } from '../lib/library.js';

const { PT } = globalThis;
const $ = (id) => document.getElementById(id);
// 设置项对应的控件；界面里 model 是分区的名字，所以模型名的输入框叫 modelName
const FIELD_ID = { model: 'modelName' };
const field = (f) => $(FIELD_ID[f] || f);
const FIELDS = ['baseUrl', 'apiKey', 'model', 'extraBody', 'claudeModel', 'codexModel', 'agyModel', 'lang', 'pdfFont', 'concurrency', 'range', 'ui', 'openalexKey'];

export async function api(name, args = {}) {
  const r = await chrome.runtime.sendMessage({ api: name, ...args });
  if (!r) throw new Error(T`后台没有响应，请重新加载插件`);
  if (!r.ok) throw Object.assign(new Error(r.message), { code: r.code });
  return r.value;
}

function say(el, text, kind = '') {
  el.textContent = text;
  el.className = kind;
}

let settings = await getSettings();
// 本机工具的模型清单要问它自己才知道，先把已选的那个放进去
for (const f of ['codexModel', 'agyModel']) if (settings[f]) $(f).append(new Option(settings[f], settings[f]));
for (const f of FIELDS) {
  if (field(f).type === 'checkbox') field(f).checked = settings[f] === 'on';
  else field(f).value = String(settings[f]);
}

let savedTimer;
async function save(patch) {
  settings = await saveSettings(patch);
  $('saved').textContent = T`已保存`;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => ($('saved').textContent = ''), 1500);
}

function render() {
  for (const r of document.querySelectorAll('[name=provider]')) r.checked = r.value === settings.provider;
  const local = LOCAL.includes(settings.provider);
  for (const p of document.querySelectorAll('.panel')) p.hidden = p.dataset.for !== (local ? 'local' : settings.provider);
  for (const n of document.querySelectorAll('.panel [data-for]')) n.hidden = n.dataset.for !== settings.provider;
  $('preset').value = [...$('preset').options].some((o) => o.value === settings.baseUrl) ? settings.baseUrl : '';
  if (!LOCAL.includes(settings.provider)) $('test').disabled = !isConfigured(settings);
}

for (const r of document.querySelectorAll('[name=provider]')) {
  r.addEventListener('change', async () => {
    keepLogin();
    say($('login-msg'), '', 'after');
    await save({ provider: r.value });
    render();
    say($('test-msg'), '');
    if (LOCAL.includes(r.value)) checkLocal();
  });
}
for (const f of FIELDS) {
  field(f).addEventListener(field(f).matches('input:not([type=checkbox]), textarea') ? 'input' : 'change', async () => {
    const v = field(f).type === 'checkbox' ? (field(f).checked ? 'on' : 'off') : field(f).value;
    await save({ [f]: f === 'concurrency' ? Number(v) : v.trim() });
    if (f === 'ui') return T.use(v);
    render();
  });
}
// 停下输入再检查一次密钥
let keyTimer;
async function checkKey() {
  const key = $('openalexKey').value.trim();
  if (!key) return say($('openalex-msg'), '');
  say($('openalex-msg'), T`正在检查`);
  const r = await api('checkOpenAlexKey').catch((e) => ({ state: 'failed', message: e.message }));
  if ($('openalexKey').value.trim() !== key) return; // 等结果时又改了
  const left = r.left === null || r.left === undefined || !r.all ? '' : T`，今天的额度还剩 ${Math.round((r.left / r.all) * 100)}%`;
  say($('openalex-msg'), {
    ok: T`密钥可以用${left}`,
    bad: T`OpenAlex 不认这个密钥，请核对一下。现在先按没有密钥查。`,
    pending: T`密钥还没激活，请点 OpenAlex 发到你邮箱里的链接。`,
  }[r.state] || T`没能检查：${r.message}`, r.state === 'ok' ? 'good' : 'bad');
}
$('openalexKey').addEventListener('input', () => {
  say($('openalex-msg'), '');
  clearTimeout(keyTimer);
  keyTimer = setTimeout(checkKey, 700);
});
$('preset').addEventListener('change', async () => {
  const url = $('preset').value;
  if (!url) return $('baseUrl').focus();
  $('baseUrl').value = url;
  $('models').replaceChildren();
  await save({ baseUrl: url });
  render();
});

$('fetch-models').addEventListener('click', async () => {
  say($('models-msg'), T`正在获取`);
  try {
    const list = await api('listModels', { settings });
    $('models').replaceChildren(...list.map((m) => Object.assign(document.createElement('option'), { value: m })));
    say($('models-msg'), list.length ? T`找到 ${list.length} 个模型，在输入框里点选` : T`接口没有返回模型列表，请手动填写`, list.length ? 'good' : '');
    if (list.length === 1 || (list.length && !$('modelName').value)) $('modelName').focus();
  } catch (e) {
    say($('models-msg'), T`${e.message}。也可以手动填写模型名。`, 'bad');
  }
});

// ---------- 本机来源：装连接程序 → 安装 → 登录 ----------

const APPS = {
  claude: { name: 'Claude Code', install: 'curl -fsSL https://claude.ai/install.sh | bash', doc: 'https://code.claude.com/docs/en/setup' },
  codex: { name: T`ChatGPT 的 Codex`, install: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', doc: 'https://learn.chatgpt.com/docs/codex/cli' },
  agy: { name: T`Antigravity 命令行`, install: 'curl -fsSL https://antigravity.google/cli/install.sh | bash', doc: 'https://antigravity.google/docs/cli/' },
};
// 开头多一个空格：终端刚打开时如果正在问别的（例如 oh-my-zsh 要不要更新），被吃掉的只是空格，命令还是完整的
const HOST_INSTALL = 'curl -fsSL https://github.com/z3roll/refract/releases/latest/download/install.sh | bash';
// 只在斜杠后面折行；复制出来仍是完整的一行
$('host-cmd').append(...HOST_INSTALL.split(/(?<=[^/:]\/)/).flatMap((x) => [x, document.createElement('wbr')]));
const mac = /mac/i.test(navigator.userAgentData?.platform || navigator.platform);
const safari = chrome.runtime.getURL('').startsWith('safari');
document.querySelector('#step-host .mac').hidden = !mac || safari;
document.querySelector('#step-host .safari').hidden = !safari;
document.querySelector('#step-host .other').hidden = mac;
for (const [id, command] of [['copy-host', () => HOST_INSTALL], ['copy-install', () => APPS[settings.provider].install]]) {
  const label = $(id).textContent;
  let timer;
  $(id).onclick = async () => {
    const done = await navigator.clipboard.writeText(` ${command()}`).then(() => true, () => false);
    if (!done) getSelection().selectAllChildren($(id === 'copy-host' ? 'host-cmd' : 'install-cmd'));
    $(id).textContent = done ? T`已复制，去终端粘贴` : T`已选中，按 ⌘C 复制`;
    clearTimeout(timer);
    timer = setTimeout(() => ($(id).textContent = label), 6000);
  };
}

const STATE = { host: [T`要先装连接程序`, 'todo'], old: [T`连接程序要更新`, 'todo'], app: [T`没有安装`, ''], login: [T`已安装，还没登录`, 'todo'], ready: [T`已登录，可以用`, 'good'], error: [T`检测失败`, 'todo'] };

/** 走到哪一步了：'host' | 'old' | 'app' | 'login' | 'ready' | 'error' */
async function stepOf(provider, models = false) {
  try {
    const s = await api('localStatus', { provider, models });
    // 旧的连接程序不会说有没有装，也不认识另外两家
    if (s.outdated) return { step: 'old', s };
    return { step: !s.installed ? 'app' : !s.loggedIn ? 'login' : 'ready', s };
  } catch (e) {
    return { step: e.code === 'no-host' ? 'host' : 'error', message: e.message };
  }
}

function showState(provider, step) {
  const [text, kind] = STATE[step];
  Object.assign($(`state-${provider}`), { textContent: text, className: `state ${kind}`, hidden: false });
}

const showOthers = () => LOCAL.filter((p) => p !== settings.provider).forEach((p) => stepOf(p).then(({ step }) => showState(p, step)));

let watching;
let keepLogin; // 换了来源，等着确认的“退出登录”要作废
let hostReady;
async function checkLocal(quiet = false) {
  const { provider } = settings;
  if (!LOCAL.includes(provider)) return;
  clearTimeout(watching);
  const dot = document.querySelector('#local-status .dot');
  const msg = document.querySelector('#local-status .msg');
  if (!quiet) {
    dot.className = 'dot';
    msg.textContent = T`正在检测`;
  }
  const { step, s, message } = await stepOf(provider);
  if (provider !== settings.provider) return; // 等结果时又换了来源
  showState(provider, step);
  const ready = !['host', 'old', 'error'].includes(step);
  if (hostReady === false && ready) {
    // 刚装好连接程序：别的来源和备份也能用了
    showOthers();
    showCloud();
  }
  hostReady = ready;
  const app = APPS[provider];
  for (const n of document.querySelectorAll('#steps .app')) n.textContent = app.name;
  $('install-cmd').textContent = app.install;
  $('install-doc').href = app.doc;
  const at = { host: 0, old: 0, app: 1, login: 2, ready: 3 }[step] ?? -1;
  $('steps').hidden = step === 'ready' || step === 'error';
  ['step-host', 'step-app', 'step-login'].forEach((id, i) => ($(id).className = i < at ? 'done' : i === at ? 'now' : ''));
  dot.className = `dot ${step === 'ready' ? 'good' : step === 'error' ? 'bad' : ''}`;
  const how = { claude: s?.plan ? T`（${s.plan} 套餐）` : '', codex: s?.plan === 'API key' ? T`（用的是 API key，另外计费）` : T`（ChatGPT 账号）`, agy: '' }[provider];
  msg.textContent = step === 'ready' ? T`${app.name} 已登录${how}，可以用了` : step === 'error' ? message : T`完成当前这一步后，这里会自动更新`;
  $('test').disabled = step !== 'ready';
  $('logout').hidden = step !== 'ready';
  if (step === 'ready') loadModels(provider);
  // 用户正在终端里操作，隔几秒看一次，不用自己点“重新检测”
  else if (!document.hidden) watching = setTimeout(() => checkLocal(true), 3000);
}
document.addEventListener('visibilitychange', () => !document.hidden && LOCAL.includes(settings.provider) && checkLocal(true));

async function loadModels(provider) {
  if (provider === 'claude') return;
  const { s } = await stepOf(provider, true);
  if (!s?.models?.length) return;
  const select = $(`${provider}Model`);
  const chosen = settings[`${provider}Model`];
  const list = s.models.some((m) => m.id === chosen) || !chosen ? s.models : [{ id: chosen, name: chosen }, ...s.models];
  select.replaceChildren(select.options[0], ...list.map((m) => new Option(m.name, m.id)));
  select.value = chosen;
}

for (const [id, action] of [['do-install', 'install'], ['login-terminal', 'login']]) {
  $(id).onclick = async () => {
    $(id).disabled = true;
    try {
      await api('setupLocal', { provider: settings.provider, action });
      document.querySelector('#local-status .msg').textContent = T`终端已经打开，请在那里继续`;
    } catch (e) {
      document.querySelector('#local-status .msg').textContent = T`没能打开终端：${e.message}`;
    }
    setTimeout(() => ($(id).disabled = false), 3000);
  };
}
$('login-terminal').addEventListener('click', () => say($('login-msg'), T`终端如果先问了别的，例如要不要更新 oh-my-zsh，先回答它，再回来点一次。`, 'after'));
// 登录：官方命令自己打开浏览器。旧的连接程序不会，就还用终端
$('do-login').onclick = async () => {
  const { provider } = settings;
  say($('login-msg'), T`正在打开浏览器`, 'after');
  $('do-login').disabled = true;
  setTimeout(() => ($('do-login').disabled = false), 3000); // 关错了页面可以再点一次
  try {
    await api('loginLocal', { provider });
    say($('login-msg'), '', 'after');
  } catch (e) {
    if (provider !== settings.provider) return;
    if (e.code === 'old-host') return $('login-terminal').click();
    say($('login-msg'), e.message, 'after bad');
  }
  if (provider === settings.provider) checkLocal(true);
};
chrome.storage.session.onChanged.addListener(({ signIn }) => {
  const { provider, url = '' } = signIn?.newValue || {};
  if (provider !== settings.provider || !/^https:\/\/(claude\.ai|claude\.com|auth\.openai\.com|accounts\.google\.com)\//.test(url)) return;
  say($('login-msg'), T`请在浏览器里登录，好了以后这里会自动更新。`, 'after');
  $('login-msg').append(' ', Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener noreferrer', textContent: T`没有打开？点这里` }));
});
$('recheck').addEventListener('click', () => checkLocal());
keepLogin = confirmTwice($('logout'), () => {
  say($('logout-note'), T`这台电脑上的 ${APPS[settings.provider].name} 会一起退出，终端里再用要重新登录。`);
  return T`再点一次确定`;
}, () => signOut(settings.provider), () => say($('logout-note'), ''));
async function signOut(provider) {
  $('logout').disabled = true;
  try {
    await api('logoutLocal', { provider });
    say($('test-msg'), '');
  } catch (e) {
    say($('test-msg'), e.code === 'old-host' ? T`连接程序要更新` : e.message, 'bad');
  }
  $('logout').disabled = false;
  checkLocal();
}
$('leave').append(PT.icon('back', 15), T`返回`);
$('leave').onclick = () => api('leaveOptions');

$('test').addEventListener('click', async () => {
  $('test').disabled = true;
  say($('test-msg'), T`正在翻译`);
  try {
    const r = await api('test');
    say($('test-msg'), T`${r.text}（${(r.ms / 1000).toFixed(1)} 秒）`, 'good');
  } catch (e) {
    say($('test-msg'), e.message, 'bad');
    if (e.code === 'auth' && LOCAL.includes(settings.provider)) checkLocal();
  }
  $('test').disabled = false;
});

// ---------- 知识库 ----------


// 点第一下变成确认，再点一下才执行。确认的字要短，免得把旁边的内容挤窄；要多说的写在别处，cancelled 里收回
export function confirmTwice(button, question, run, cancelled = () => {}) {
  const label = button.textContent;
  let timer;
  const reset = () => {
    clearTimeout(timer);
    button.textContent = label;
    if (button.dataset.sure) cancelled();
    delete button.dataset.sure;
  };
  button.onclick = async () => {
    if (!button.dataset.sure) {
      button.dataset.sure = '1';
      button.textContent = typeof question === 'function' ? question() : question;
      timer = setTimeout(reset, 5000);
      return;
    }
    reset();
    await run();
  };
  return reset;
}

async function showUsage() {
  const [u, library] = [await api('usage'), await readLibrary()];
  $('usage').textContent = T`${Object.keys(library).length} 篇论文，占用 ${PT.formatSize(u.bytes)}。清除浏览数据不会删掉它们。`;
  $('stray-note').hidden = u.strayBytes < 50000; // 零星几条不值得打扰
  $('stray-text').textContent = T`有 ${PT.formatSize(u.strayBytes)} 旧缓存不属于任何论文。`;
}
$('stray').onclick = async () => {
  await api('removeStray');
  showUsage();
};
$('kb').onclick = () => api('openKb');

// ---------- 回收站 ----------

async function showBin() {
  const { items, error } = await api('trash');
  const size = items.reduce((n, x) => n + (x.size || 0), 0);
  $('bin-note').textContent = `${items.length ? T`${items.length} 篇，约 ${PT.formatSize(size)}。恢复后回到原来的文件夹。` : T`空的。删掉的论文会先放在这里。`}${error ? ` ${T`云盘里的暂时读不到，原因见上面的“自动备份”。`}` : ''}`;
  $('bin').hidden = $('bin-restore').hidden = $('bin-clear').hidden = !items.length;
  const act = (name, ids) => async () => {
    say($('file-msg'), '');
    try {
      await api(name, { ids });
    } catch (e) {
      say($('file-msg'), e.message, 'bad');
    }
    await showBin();
    showUsage();
  };
  const ids = items.map((x) => x.id);
  $('bin-restore').onclick = act('restorePapers', ids);
  confirmTwice($('bin-clear'), T`确定彻底删除 ${items.length} 篇？`, act('purgePapers', ids));
  $('bin').replaceChildren(...items.map((x) => {
    const name = Object.assign(document.createElement('b'), { textContent: x.title, title: x.title });
    const when = Object.assign(document.createElement('small'), { textContent: T`${PT.formatDay(x.gone)}删除` });
    const text = document.createElement('span');
    text.append(name, when);
    const back = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: T`恢复`, onclick: act('restorePapers', [x.id]) });
    const wipe = Object.assign(document.createElement('button'), { type: 'button', className: 'link danger', textContent: T`彻底删除` });
    confirmTwice(wipe, T`再点一次确定`, act('purgePapers', [x.id]));
    const li = document.createElement('li');
    li.append(text, back, wipe);
    return li;
  }));
}
chrome.storage.local.onChanged.addListener((c) => (c.trash || c.library) && showBin().then(showUsage));
showBin();

// ---------- 自动备份 ----------

// 平时自动同步，不用管；出错时按钮变成“重试”，备份里有本机没有的论文时才出现“从备份恢复”
async function showCloud() {
  const c = await api('cloud');
  $('cloud-on').hidden = !c;
  $('cloud-off').hidden = $('cloud-none').hidden = $('cloud-restore-row').hidden = true;
  if (c) {
    $('cloud-dot').className = `dot ${c.error ? 'bad' : c.last ? 'good' : ''}`;
    $('cloud-reveal').textContent = T.place(c.name);
    const time = c.last && new Date(c.last).toLocaleString(T.locale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    $('cloud-msg').textContent = c.error || (c.busy || !c.last ? T`正在同步` : T`${time} 已同步`);
    $('cloud-act').textContent = c.error ? T`重试` : T`停止备份`;
    $('cloud-act').onclick = c.error ? working($('cloud-act'), T`正在同步`, () => api('cloudSync')) : stop;
    $('cloud-restore-row').hidden = !c.cleared;
    return;
  }
  try {
    const places = await api('cloudPlaces');
    $('places').replaceChildren(...places.map((p) => new Option(T.place(p.name), p.path)), new Option(T`选其他文件夹…`, ''));
    $('cloud-off').hidden = false;
  } catch {
    $('cloud-none').hidden = false;
  }
}
const working = (button, text, run) => async () => {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = text;
  say($('file-msg'), '');
  try {
    await run();
  } catch (e) {
    say($('file-msg'), e.message, 'bad');
  }
  Object.assign(button, { disabled: false, textContent: label });
  showCloud();
  showUsage();
};
const stop = async () => {
  await api('cloudDisconnect');
  say($('file-msg'), T`已停止自动备份，备份文件还留在原处。`);
  showCloud();
};
$('cloud-connect').onclick = working($('cloud-connect'), T`正在开启`, async () => {
  let root = $('places').value;
  let name = $('places').selectedOptions[0].textContent;
  if (!root) {
    root = await api('cloudPick');
    if (!root) return;
    name = root.split('/').pop();
  }
  await api('cloudConnect', { root, name });
});
$('cloud-restore').onclick = working($('cloud-restore'), T`正在恢复`, () => api('cloudRestore'));
$('cloud-reveal').onclick = () => api('cloudReveal').catch((e) => say($('file-msg'), e.message, 'bad'));
chrome.storage.local.onChanged.addListener((c) => c.cloud && showCloud());

$('export').onclick = working($('export'), T`正在导出`, async () => {
  const { name, blob, count } = await exportAll(await api('labels'), (i, n) => say($('file-msg'), T`正在导出 ${i}/${n}`));
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  say($('file-msg'), T`导出了 ${count} 篇，每篇一个文件，层级见里面的 Index.md。要导回来就选整个压缩包。`, 'good');
});
$('import').onclick = () => $('import-file').click();
$('import-file').onchange = async () => {
  const [file] = $('import-file').files;
  $('import-file').value = '';
  if (!file) return;
  const msg = $('file-msg');
  try {
    say(msg, T`正在读取文件`);
    const { papers, layout } = await readExport(file);
    say(msg, '');
    const sure = await PT.confirm({
      title: T`导入后会覆盖现在的所有内容`, what: file.name, ok: T`覆盖并导入`,
      text: T`文件里有 ${papers.length} 篇论文、${layout.folders.length} 个文件夹。文献库会整个换成文件里的，文件里没有的论文移到回收站。确定要导入吗？`,
    });
    if (!sure) return say(msg, T`没有导入，什么都没变`);
    // 先把译文、解释这些内容写进去，全部写好了再一次换掉文献库；中途出错时原来的都还在
    for (const [i, b] of papers.entries()) {
      say(msg, T`正在导入 ${i + 1}/${papers.length}`);
      const mine = new Set([...Object.values(b.keys.t).flat(), ...(b.keys.x || [])]);
      const data = Object.fromEntries(Object.entries(b.data || {}).filter(([k, v]) => mine.has(k) && /^[cr]:[0-9a-f]+$/.test(k) && v !== null));
      await chrome.storage.local.set(data);
    }
    const done = await api('importAll', { papers: papers.map(({ id, meta, keys, source }) => ({ id, meta, keys, source })), layout });
    say(msg, `${T`导入好了：${done.papers} 篇论文，${done.folders} 个文件夹。`}${done.binned ? T`原来的 ${done.binned} 篇在回收站里。` : ''}`, 'good');
  } catch (e) {
    say(msg, e instanceof SyntaxError ? T`文件读不懂，可能不完整` : e.message, 'bad');
  }
  showUsage();
};
// ---------- 从 Zotero 导入 ----------

const zoteroSay = (text, kind = '') => {
  $('zotero-row').hidden = !text;
  say($('zotero-msg'), text, kind);
};
$('zotero').onclick = working($('zotero'), T`正在读取 Zotero`, async () => {
  $('zotero-undo').hidden = true;
  zoteroSay('');
  try {
    const z = await api('zoteroLook');
    if (!z.papers) return zoteroSay(T`Zotero 里没有找到论文`);
    const sure = await PT.confirm({
      title: z.papers > z.saved ? T`从 Zotero 加进来 ${z.papers - z.saved} 篇论文？` : T`按 Zotero 补一遍文件夹？`, ok: z.papers > z.saved ? T`加进来` : T`补上`, calm: true,
      text: `${T`文件夹有 ${z.folders} 个，层级照旧。`}${z.saved ? T`另有 ${z.saved} 篇文献库里已经有了，只补上文件夹。` : ''}${T`PDF、标签和笔记不带过来。`}`,
    });
    if (!sure) return zoteroSay(T`没有导入，什么都没变`);
    const done = await api('zoteroAdd');
    zoteroSay([
      done.added.length || done.folders.length ? T`加进来 ${done.added.length} 篇论文，新建 ${done.folders.length} 个文件夹。` : T`没有新的论文。`, done.met ? T`${done.met} 篇原来就有，只补了文件夹。` : '',
      z.twins ? T`Zotero 里有 ${z.twins} 条是重复的，已经合并。` : '', z.skipped ? T`${z.skipped} 条不是论文，或者只有 PDF 没有论文信息，没有加。` : '',
    ].join(''), 'good');
    $('zotero-undo').hidden = !done.added.length && !done.folders.length;
    $('zotero-undo').onclick = async () => {
      $('zotero-undo').hidden = true;
      await api('zoteroUndo', { done });
      zoteroSay(T`已撤销，加进来的 ${done.added.length} 篇在回收站里`);
      showUsage();
    };
  } catch (e) {
    zoteroSay(e.message, 'bad');
  }
  showUsage();
});

confirmTwice($('clear'), T`再点一次，删掉这台电脑上的论文、译文、笔记和回收站，不能撤销`, async () => {
  await api('removeAll');
  say($('file-msg'), T`已清空`);
  showUsage();
  showCloud();
});
showUsage();
showCloud();

render();
checkLocal();
// 其他几家也看一眼，让用户知道自己电脑上哪个已经能用
showOthers();
api('config').then((c) => PT.warnStale(c, $('update')), () => {});

// ---------- 分区 ----------

function showPane() {
  const id = document.querySelector(`.panes > [id="${location.hash.slice(1)}"]`) ? location.hash.slice(1) : 'model';
  for (const n of document.querySelectorAll('.panes > section')) n.hidden = n.id !== id;
  for (const a of document.querySelectorAll('nav a')) a.toggleAttribute('aria-current', a.hash === `#${id}`);
  document.querySelector(`nav a[href="#${id}"]`).setAttribute('aria-current', 'page');
  scrollTo(0, 0);
}
addEventListener('hashchange', showPane);
showPane();
