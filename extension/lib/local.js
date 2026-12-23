// 通过 Chrome Native Messaging 调用本机的 Claude Code、ChatGPT（Codex）或 Antigravity；Safari 里改成连一直运行着的连接程序（见 callBridge）。
// 登录由它们自己完成，插件不接触、不保存任何账号凭据。
import { LlmError } from './errors.js';

const HOST = 'com.paper_translator.claude';
export const NEED = 6; // 需要的连接程序版本，和 host.py 里的 VERSION 对应
let port = null;
let nextId = 1;
const pending = new Map();

function connect() {
  if (port) return port;
  port = chrome.runtime.connectNative(HOST);
  port.onMessage.addListener((msg) => pending.get(msg.id)?.(msg));
  port.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message || '';
    port = null;
    const missing = /not found|forbidden/i.test(reason);
    const error = missing
      ? NO_HOST()
      : { code: 'host-exit', message: T`本机连接程序意外退出${reason ? `：${reason}` : ''}` };
    for (const cb of [...pending.values()]) cb({ type: 'error', ...error });
    pending.clear();
  });
  return port;
}

/** 连接程序更新过以后，浏览器里跑着的还是旧的那个：没有事在做就断开，下次用到时会启动新的 */
export function restartHost() {
  if (!port || pending.size) return;
  const old = port;
  port = null;
  old.disconnect();
}

// 连接程序的提示是中文的；后半截是程序名、路径这类内容，只翻前半截
const STARTS = ['这台电脑上没有找到 ', '找不到备份文件夹，云盘可能没有打开：', '调用本机程序失败：'];
const translate = (text = '') => {
  // macOS 的隐私权限。它看的是运行连接程序的 Python，不是 Chrome；系统自带的 Python 一律拒绝，不会弹窗问
  if (/Operation not permitted|Permission denied/.test(text)) return T`macOS 没有允许连接程序读写备份文件夹。重新装一次连接程序，再点“重试”；弹窗问 Python 能不能访问时，点“允许”。`;
  const start = STARTS.find((s) => text.startsWith(s));
  return start ? T(`${start}{0}`, text.slice(start.length)) : T(text);
};

// Safari 不让插件启动本机的程序（connectNative 不报错也不回应），改成连一直运行着的 host.py --serve
const SAFARI = chrome.runtime.getURL('').startsWith('safari');
const BRIDGE = 'http://127.0.0.1:8763/'; // 端口和 host.py 里的 PORT 对应
const FATAL = new Set(['no-host', 'no-claude', 'auth', 'limit', 'model']);
const failed = (msg) => new LlmError(translate(msg.message), { code: msg.code, fatal: FATAL.has(msg.code), retryable: !FATAL.has(msg.code), retryAfter: msg.code === 'busy' ? 8 : 0 });
const NO_HOST = () => ({ code: 'no-host', message: T`还没有安装本机连接程序，请按设置页的说明装一次` });
const quit = (why = '') => failed({ code: 'host-exit', message: T`本机连接程序意外退出${why}` });

/** 每问一次发一个请求，回答一行一条 */
async function callBridge(message, { onDelta, signal } = {}) {
  const id = crypto.randomUUID();
  const post = (body, s) => fetch(BRIDGE, { method: 'POST', headers: { 'content-type': 'application/json', 'x-refract': '1' }, body: JSON.stringify(body), signal: s });
  try {
    const res = await post({ ...message, id }, signal).catch((e) => {
      throw signal?.aborted ? e : failed(NO_HOST());
    });
    if (!res.ok) throw quit(`：${res.status}`);
    const lines = res.body.pipeThrough(new TextDecoderStream()).getReader();
    for (let text = ''; ;) {
      const { value, done } = await lines.read();
      if (done) throw quit();
      text += value;
      for (let end; (end = text.indexOf('\n')) >= 0; text = text.slice(end + 1)) {
        const msg = JSON.parse(text.slice(0, end));
        if (msg.type === 'delta') onDelta?.(msg.text);
        else if (msg.type === 'error') throw failed(msg);
        else return msg;
      }
    }
  } catch (e) {
    if (!signal?.aborted) throw e;
    post({ id, type: 'cancel' }).catch(() => {});
    throw new DOMException(T`已取消`, 'AbortError');
  }
}

function call(message, { onDelta, signal } = {}) {
  if (SAFARI) return callBridge(message, { onDelta, signal });
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const finish = (fn, value) => {
      pending.delete(id);
      signal?.removeEventListener('abort', abort);
      fn(value);
    };
    const abort = () => {
      port?.postMessage({ id, type: 'cancel' });
      finish(reject, new DOMException(T`已取消`, 'AbortError'));
    };
    if (signal?.aborted) return reject(new DOMException(T`已取消`, 'AbortError'));
    signal?.addEventListener('abort', abort);
    pending.set(id, (msg) => {
      if (msg.type === 'delta') onDelta?.(msg.text);
      else if (msg.type === 'error') {
        finish(reject, failed(msg));
      } else finish(resolve, msg);
    });
    connect().postMessage({ ...message, id });
  });
}

/** provider: 'claude' | 'codex' | 'agy' → { version, installed, loggedIn, plan, models: [{ id, name }] }；models 为真才去问有哪些模型，慢一点 */
export const localStatus = (provider, models = false) => call({ type: 'status', provider, models });

/** 在“终端”里打开官方的安装或登录命令，用户自己完成 */
export const setupLocal = (provider, action) => call({ type: 'setup', provider, action });
/** 运行官方的登录命令，等到登录完。onUrl 收到官方登录页的网址，浏览器没弹出来时用 */
export const loginLocal = (provider, onUrl) => call({ type: 'login', provider }, { onDelta: onUrl });
/** 运行官方的退出命令；会连同终端里的官方程序一起退出 */
export const logoutLocal = (provider) => call({ type: 'logout', provider });

/** 备份文件夹的读写，type 见 host.py 里的 cloud_*；结果里的 text 是读到的内容 */
export async function cloudCall(type, args = {}) {
  let text = '';
  const res = await call({ type: `cloud-${type}`, ...args }, { onDelta: (t) => (text += t) });
  return { ...res, text };
}

const LIGHT = 'gemini-helium-low';
let noLight = false;

export async function streamLocal({ settings, system, user, onText, signal }) {
  const { provider } = settings;
  const model = { claude: settings.claudeModel, codex: settings.codexModel, agy: settings.agyModel }[provider];
  const ask = (m) => call({ type: 'translate', provider, model: m, system, user }, { onDelta: onText, signal });
  // 没选过 Antigravity 模型就用低思考强度的：翻译不需要多想，输出只有默认的五分之一，也快得多
  const res = provider === 'agy' && !model && !noLight
    ? await ask(LIGHT).catch((e) => {
      if (!/invalid model|not recognized/i.test(e.message)) throw e;
      noLight = true; // 这个账号没有它，用 Antigravity 自己的默认
      return ask('');
    })
    : await ask(model);
  return { truncated: res.stopReason === 'max_tokens', usage: res.usage };
}
