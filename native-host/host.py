#!/usr/bin/env python3
"""Refract 的本机连接程序。

Chrome 用 Native Messaging 启动它（标准输入输出，不开网络端口）。Safari 不让插件启动本机的程序，
所以另有 host.py --serve：一直运行着，只在本机的 127.0.0.1 上等 Safari 里的 Refract 来问（见 serve）。它把翻译请求交给本机已经登录的
官方命令行：Claude Code（claude -p）、ChatGPT（codex exec）或 Antigravity（agy），再把结果送回插件。
这里不读取、不转存任何账号凭据。

论文内容不可信，里面可能藏着指令，所以三家都只能输出文字：
  claude  关掉全部工具
  codex   关不干净，所以既从模型清单里去掉读写文件和执行代码的工具，又放进系统沙箱
  agy     用规则拒绝全部工具，再放进系统沙箱
沙箱里不能启动别的程序，也读不到用户目录里除它自己的配置以外的文件。

另外还做两件事：在“终端”里打开官方的安装或登录命令，由用户自己完成；把论文库备份到用户选的云盘文件夹。
"""
import glob
import http.server
import json
import os
import queue
import random
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time

VERSION = 6  # 和 extension/lib/local.js 里的 NEED 对应；改了这里的功能就一起加一
HOME = os.path.expanduser("~")
CONFIG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "claude-path.txt")
out_lock = threading.Lock()
procs = {}
procs_lock = threading.Lock()
PORT = 8763  # --serve 用的端口，和 extension/lib/local.js 里的 BRIDGE 对应
streams = None  # --serve 时：请求号 → 等着发回去的消息


def send(msg):
    if streams is not None:
        waiting = streams.get(msg.get("id"))
        if waiting:
            waiting.put(msg)
        return
    data = json.dumps(msg, ensure_ascii=False).encode("utf-8")
    with out_lock:
        sys.stdout.buffer.write(struct.pack("@I", len(data)) + data)
        sys.stdout.buffer.flush()


def receive():
    head = sys.stdin.buffer.read(4)
    if len(head) < 4:
        return None
    return json.loads(sys.stdin.buffer.read(struct.unpack("@I", head)[0]).decode("utf-8"))


def find_claude():
    """优先用 claude-path.txt 指定的路径，其次是常见安装位置，最后是 Claude 桌面版自带的那份。"""
    if os.path.exists(CONFIG):
        with open(CONFIG, encoding="utf-8") as f:
            path = f.read().strip()
        if path and os.access(path, os.X_OK):
            return path
    candidates = [
        os.path.join(HOME, ".local/bin/claude"),
        os.path.join(HOME, ".claude/local/claude"),
        "/opt/homebrew/bin/claude",
        "/usr/local/bin/claude",
        shutil.which("claude") or "",
    ]
    for path in candidates:
        if path and os.access(path, os.X_OK):
            return path
    bundled = glob.glob(os.path.join(
        HOME, "Library/Application Support/Claude/claude-code/*/*/claude.app/Contents/MacOS/claude"))
    bundled = [p for p in bundled if os.access(p, os.X_OK)]
    if bundled:
        def version(p):
            return [int(n) for n in re.findall(r"\d+", p.split("/claude-code/")[1].split("/")[0])]
        return max(bundled, key=version)
    return None


def child_env():
    keep = ("HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY",
            "https_proxy", "http_proxy", "no_proxy", "CLAUDE_CONFIG_DIR")
    env = {k: os.environ[k] for k in keep if k in os.environ}
    env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
    return env


NAMES = {"claude": "Claude Code", "codex": "ChatGPT（Codex）", "agy": "Antigravity"}


def classify(text, provider="claude"):
    low = text.lower()
    name = NAMES[provider]
    if "429" in low or "too many requests" in low or "overloaded" in low:
        return "busy", name + " 暂时限流：" + text
    if any(w in low for w in ("authenticat", "oauth", "/login", "log in", "not logged in", "invalid api key", "401")):
        return "auth", "本机 %s 没有登录或登录已失效，请在终端重新登录（设置页有命令）" % name
    if ("limit" in low and any(w in low for w in ("usage", "hit your", "reached", "resets"))) or "quota" in low:
        return "limit", "%s 的用量已到上限：%s" % (name, text)
    if "model" in low and any(w in low for w in ("not exist", "not found", "may not have access", "issue with the selected")):
        return "model", "这个账号用不了所选模型：" + text
    return "claude", "%s 报错：%s" % (name, text)


# ---------- 系统沙箱（codex 和 agy 用） ----------

def first_file(paths):
    return next((os.path.realpath(p) for p in paths if p and os.path.isfile(p) and os.access(p, os.X_OK)), None)


def find_codex():
    # npm 装的 codex 是 node 脚本，直接用它带的本机程序；也可以用 ChatGPT 桌面版自带的那份
    vendor = "node_modules/@openai/codex/**/vendor/*/bin/codex"
    npm = [p for root in ("/opt/homebrew/lib", "/usr/local/lib", os.path.join(HOME, ".npm-global/lib"))
           for p in glob.glob(os.path.join(root, vendor), recursive=True)]
    casks = glob.glob("/opt/homebrew/Caskroom/codex/*/codex-*")
    return first_file(npm + casks + [os.path.join(HOME, ".local/bin/codex"),
                                     "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex"])


def find_agy():
    return first_file([os.path.join(HOME, ".local/bin/agy"), "/opt/homebrew/bin/agy", "/usr/local/bin/agy"])


def sandboxed(cmd, workdir, config, hidden=(), writable=(), helpers=()):
    """只许运行这一个程序；用户目录里只能读它自己的配置目录，hidden 里的除外"""
    tool = "/usr/bin/sandbox-exec"
    if not os.access(tool, os.X_OK):
        raise RuntimeError("这台电脑没有系统沙箱，为了安全不使用这个来源")
    work = os.path.realpath(workdir)

    def rules(paths):
        if any(c in p for p in paths for c in '"\\\n'):
            raise RuntimeError("路径里有特殊字符")
        return " ".join('(subpath "%s")' % p for p in paths)

    keychain = os.path.join(HOME, "Library/Keychains")
    profile = "\n".join([
        "(version 1)", "(allow default)",
        "(deny process-exec)", "(allow process-exec %s)" % rules([cmd[0], *helpers]),
        "(deny file-read-data %s)" % rules(["/Users", "/private/tmp", "/private/var/folders", "/Volumes"]),
        "(allow file-read-data %s)" % rules([cmd[0], config, keychain, work]),
        "(deny file-read-data %s)" % rules(hidden) if hidden else "",
        "(deny file-write* %s)" % rules(["/Users", "/private/tmp", "/Volumes"]),
        "(allow file-write* %s)" % rules([work, keychain, *writable]),
    ])
    return [tool, "-p", profile, *cmd]


# ---------- 各家的调用方式 ----------

CODEX_HOME = os.path.realpath(os.environ.get("CODEX_HOME") or os.path.join(HOME, ".codex"))
GEMINI_HOME = os.path.realpath(os.path.join(HOME, ".gemini"))
CODEX_OFF = ("shell_tool", "unified_exec", "code_mode", "code_mode_host", "apps", "plugins", "remote_plugin", "multi_agent",
             "browser_use", "browser_use_external", "browser_use_full_cdp_access", "in_app_browser", "computer_use",
             "image_generation", "goals", "hooks", "tool_suggest", "skill_mcp_dependency_install", "personality", "shell_snapshot")
catalog_lock = threading.Lock()


def codex_catalog(path, workdir):
    """codex 按这份清单决定给模型哪些工具。取它自带的清单，去掉读写文件、执行代码和子任务"""
    out = os.path.join(workdir, "codex-models.json")
    with catalog_lock:
        if not os.path.exists(out):
            run = subprocess.run(sandboxed([path, "debug", "models"], workdir, CODEX_HOME, writable=[CODEX_HOME]),
                                 capture_output=True, env=tool_env(workdir), cwd=workdir, timeout=30)
            catalog = json.loads(run.stdout)
            for m in catalog["models"]:
                m.update(input_modalities=["text"], apply_patch_tool_type=None, shell_type="disabled",
                         supports_search_tool=False, experimental_supported_tools=[], supports_parallel_tool_calls=False)
                for k in ("tool_mode", "multi_agent_version", "model_messages"):
                    m.pop(k, None)
            with open(out + ".tmp", "w", encoding="utf-8") as f:
                json.dump(catalog, f)
            os.replace(out + ".tmp", out)
    with open(out, encoding="utf-8") as f:
        return out, json.load(f)["models"]


def tool_env(workdir):
    env = child_env()
    env["TMPDIR"] = os.path.realpath(workdir)
    if "CODEX_HOME" in os.environ:
        env["CODEX_HOME"] = CODEX_HOME
    return env


def claude_command(path, model, msg, job):
    cmd = [path, "-p", "--model", model or "sonnet", "--effort", "low", "--tools", "",
           "--system-prompt", msg["system"], "--setting-sources", "", "--strict-mcp-config",
           "--disable-slash-commands", "--no-session-persistence",
           "--output-format", "stream-json", "--include-partial-messages", "--verbose"]
    return cmd, msg["user"], child_env()


def codex_command(path, model, msg, job):
    root = os.path.dirname(job)
    catalog, _ = codex_catalog(path, root)
    rules = os.path.join(job, "instructions.md")
    with open(rules, "w", encoding="utf-8") as f:
        f.write(msg["system"])
    toml = json.dumps  # JSON 字符串同时也是合法的 TOML 字符串
    cmd = [path, "exec", "--json", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules",
           "-s", "read-only", "-c", "model_catalog_json=" + toml(catalog), "-c", "model_instructions_file=" + toml(rules),
           "-c", 'model_reasoning_effort="low"', "-c", 'web_search="disabled"', "-c", "project_doc_max_bytes=0"]
    for name in CODEX_OFF:
        cmd += ["-c", "features.%s=false" % name]
    if model:
        cmd += ["-m", model]
    return sandboxed(cmd + ["-"], root, CODEX_HOME, writable=[CODEX_HOME]), msg["user"], tool_env(root)


AGY_SETTINGS = {
    "toolPermission": "strict", "agentMode": "plan", "useG1Credits": False, "disableSlashCommands": True,
    "permissions": {"deny": [a + "(*)" for a in ("command", "read_file", "write_file", "read_url", "execute_url", "download_url", "mcp", "search_web")]},
}


def agy_box(cmd, root):
    # 用户给 Antigravity 写的规则、插件和 MCP 跟翻译无关，不让它读到。目录不可写，所以也不会留下对话记录
    hidden = [os.path.join(GEMINI_HOME, p) for p in ("GEMINI.md", "AGENTS.md", "skills", "config/GEMINI.md", "config/AGENTS.md",
                                                     "config/rules", "config/skills", "config/plugins", "config/mcp_config.json")]
    return sandboxed(cmd, root, GEMINI_HOME, hidden=hidden, helpers=["/usr/bin/security"])  # 它靠这个程序取自己的登录


def agy_command(path, model, msg, job):
    root = os.path.dirname(job)
    cmd = [path, "--input-format", "stream-json", "--output-format", "stream-json", "--disable-slash-commands",
           "--settings", json.dumps(AGY_SETTINGS)]
    if model:
        cmd += ["--model", model]
    # 它没有系统提示词参数，只能和正文放在一起
    text = json.dumps({"event": "user", "message": {"content": msg["system"] + "\n\n" + msg["user"]}}, ensure_ascii=False) + "\n"
    return agy_box(cmd, root), text, tool_env(root)


def counted(total_in, cached, out):
    """用量统一成：输入（含读缓存的）、其中读缓存的、输出（含思考）"""
    return {"input": int(total_in or 0), "cached": int(cached or 0), "output": int(out or 0)}


# 读一行输出，返回 (新文字, 结果)。结果为 None 表示还没结束，否则是 {"stop": …, "usage": …} 或 {"error": …}
def claude_event(e, state):
    if e.get("type") == "stream_event":
        inner = e.get("event", {})
        delta = inner.get("delta", {})
        if inner.get("type") == "content_block_delta" and delta.get("type") == "text_delta":
            return delta["text"], None
        if inner.get("type") == "message_delta":
            state["stop"] = delta.get("stop_reason") or state.get("stop")
    elif e.get("type") == "result":
        if e.get("is_error"):
            return "", {"error": e.get("result") or ""}
        u = e.get("usage") or {}
        cached = u.get("cache_read_input_tokens") or 0  # 它的 input_tokens 不含缓存，要加起来
        return "", {"stop": state.get("stop"), "usage": u and counted(
            (u.get("input_tokens") or 0) + (u.get("cache_creation_input_tokens") or 0) + cached, cached, u.get("output_tokens"))}
    return "", None


def codex_event(e, state):
    item = e.get("item") or {}
    if e.get("type") == "item.completed" and item.get("type") == "agent_message":
        return item.get("text", ""), None
    if e.get("type") == "turn.completed":
        u = e.get("usage") or {}
        return "", {"stop": "end_turn", "usage": u and counted(u.get("input_tokens"), u.get("cached_input_tokens"), u.get("output_tokens"))}
    if e.get("type") == "turn.failed":
        return "", {"error": (e.get("error") or {}).get("message", "")}
    return "", None


def agy_event(e, state):
    step = e.get("step_update") or {}
    if step.get("step_type") == "agent_response":
        return step.get("text_delta") or "", None
    if e.get("event") == "result":
        r = e["result"]
        if r.get("status") != "SUCCESS":
            return "", {"error": r.get("error") or r.get("status", "")}
        u = r.get("usage") or {}
        out = u.get("output_tokens") or 0
        return "", {"stop": "end_turn", "usage": u and counted(max(u.get("input_tokens") or 0, (u.get("total_tokens") or 0) - out), u.get("cache_read_tokens"), out)}
    return "", None


PROVIDERS = {
    "claude": (find_claude, claude_command, claude_event),
    "codex": (find_codex, codex_command, codex_event),
    "agy": (find_agy, agy_command, agy_event),
}


def locate(mid, provider):
    path = PROVIDERS[provider][0]()
    if not path:
        send({"id": mid, "type": "error", "code": "no-claude", "message": "这台电脑上没有找到 " + NAMES[provider]})
    return path


def signed_in(provider, path, workdir):
    """只问官方命令行“登录了吗”，不看凭据。返回 (是否登录, 套餐)"""
    if provider == "claude":
        run = subprocess.run([path, "auth", "status"], capture_output=True, text=True, env=child_env(), cwd=workdir, timeout=30)
        try:
            info = json.loads(run.stdout)
        except ValueError:
            info = {}
        return bool(info.get("loggedIn")), info.get("subscriptionType")
    if provider == "codex":
        run = subprocess.run(sandboxed([path, "login", "status"], workdir, CODEX_HOME, writable=[CODEX_HOME]),
                             capture_output=True, text=True, env=tool_env(workdir), cwd=workdir, timeout=30)
        text = run.stdout + run.stderr
        return run.returncode == 0, "ChatGPT" if "ChatGPT" in text else "API key"
    run = subprocess.run(agy_box([path, "login", "--status"], workdir), capture_output=True, env=tool_env(workdir), cwd=workdir, timeout=30)
    return run.returncode == 0, None


def models_of(provider, path, workdir):
    if provider == "codex":
        return [{"id": m["slug"], "name": m.get("display_name") or m["slug"]} for m in codex_catalog(path, workdir)[1] if m.get("visibility") == "list"]
    if provider == "agy":
        run = subprocess.run(agy_box([path, "models"], workdir), capture_output=True, text=True, env=tool_env(workdir), cwd=workdir, timeout=40)
        return [dict(zip(("id", "name"), (x.strip() for x in line.split("\t", 1)))) for line in run.stdout.splitlines() if "\t" in line]
    return []


def status(mid, workdir, msg):
    """装了没有、登录没有；msg.models 为真时再列出可选的模型（要联网，慢一点）"""
    provider = msg.get("provider") or "claude"
    path = PROVIDERS[provider][0]()
    reply = {"id": mid, "type": "status", "version": VERSION, "installed": bool(path), "path": path, "loggedIn": False, "plan": None, "models": []}
    if path:
        reply["loggedIn"], reply["plan"] = signed_in(provider, path, workdir)
        if reply["loggedIn"] and msg.get("models"):
            reply["models"] = models_of(provider, path, workdir)
    send(reply)


# ---------- 在终端里安装、登录 ----------

# 命令都写在装好的 setup.command 里，页面只能选哪一家、安装还是登录。
# 那个文件必须由 install.sh 放好：浏览器启动的程序新建的脚本，会被 macOS 当成下载来的拦住
def setup(mid, workdir, msg):
    provider, action = msg["provider"], msg["action"]
    if provider not in PROVIDERS or action not in ("install", "login"):
        raise RuntimeError("不认识的请求")
    here = os.path.dirname(os.path.abspath(__file__))
    script = os.path.join(here, "setup.command")
    if not os.path.exists(script):
        raise RuntimeError("连接程序不完整，请重新装一次")
    with open(os.path.join(here, "setup.txt"), "w", encoding="utf-8") as f:
        f.write("%s\n%s\n%s\n" % (provider, action, PROVIDERS[provider][0]() or ""))
    subprocess.run(["/usr/bin/open", "-a", "Terminal", script], check=True, timeout=20)
    send({"id": mid, "type": "done"})


LOGIN = {"claude": ["auth", "login"], "codex": ["login"], "agy": ["login"]}
SIGN_IN = re.compile(r"https://(?:claude\.ai|claude\.com|auth\.openai\.com|accounts\.google\.com)/[^\s\x1b]+")
logins = {}


def login(mid, workdir, msg):
    """运行官方的登录命令，它自己打开浏览器里的官方登录页并等着。不经过终端：终端启动时可能先问别的，把命令的开头吃掉。
    官方登录页的网址也报回去，浏览器没弹出来时可以手动点开。登录成不成，最后问官方命令"""
    provider = msg["provider"]
    path = locate(mid, provider)
    if not path:
        return
    proc = subprocess.Popen([path] + LOGIN[provider], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=child_env(), cwd=workdir)
    with procs_lock:
        before, logins[provider] = logins.get(provider), proc
        procs[mid] = proc
    if before and before.poll() is None:
        before.terminate()  # 又点了一次：只留新的这个
    timer = threading.Timer(300, proc.terminate)
    timer.start()
    told = False
    for line in proc.stdout:
        url = SIGN_IN.search(line.decode("utf-8", "replace"))
        if url and not told:
            told = True
            send({"id": mid, "type": "delta", "text": url.group(0)})
    proc.wait()
    timer.cancel()
    with procs_lock:
        procs.pop(mid, None)
        replaced = logins.get(provider) is not proc
    if not replaced and not signed_in(provider, path, workdir)[0]:
        raise RuntimeError("登录没有完成，可以再试一次")
    send({"id": mid, "type": "done"})


LOGOUT = {"claude": ["auth", "logout"], "codex": ["logout"], "agy": ["logout"]}


def logout(mid, workdir, msg):
    """运行官方的退出命令，再问一次状态确认。退出的是这台电脑上的官方程序，不只是插件"""
    provider = msg["provider"]
    path = locate(mid, provider)
    if not path:
        return
    subprocess.run([path] + LOGOUT[provider], capture_output=True, stdin=subprocess.DEVNULL, env=child_env(), cwd=workdir, timeout=40)
    if signed_in(provider, path, workdir)[0]:
        raise RuntimeError("没有退出成功，请在终端里运行官方的退出命令")
    send({"id": mid, "type": "done"})


# ---------- 云盘备份 ----------

# 只在用户选的文件夹里、自己建的这个子文件夹中读写；文件名由插件生成，这里再检查一遍
CLOUD_DIR = "论文知识库"
CLOUD_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.json")
MY_DRIVE = ("My Drive", "我的云端硬盘", "我的雲端硬碟", "マイドライブ", "내 드라이브")


def cloud_places(mid, workdir, msg):
    found = []
    base = os.path.join(HOME, "Library/CloudStorage")
    for name in sorted(os.listdir(base)) if os.path.isdir(base) else []:
        kind, _, account = name.partition("-")
        label = {"GoogleDrive": "Google Drive", "OneDrive": "OneDrive", "Dropbox": "Dropbox", "Box": "Box"}.get(kind)
        # “OneDrive-xx (21-12-26 17:03)” 是退出登录后留下的旧副本
        if label and not re.search(r" \(\d.*\)$", name):
            found.append({"name": label + ("（%s）" % account if account else ""), "path": os.path.join(base, name)})
    for label, path in (("iCloud 云盘", "Library/Mobile Documents/com~apple~CloudDocs"), ("Dropbox", "Dropbox")):
        if os.path.isdir(os.path.join(HOME, path)):
            found.append({"name": label, "path": os.path.join(HOME, path)})
    send({"id": mid, "type": "done", "places": found})


def cloud_pick(mid, workdir, msg):
    script = 'POSIX path of (choose folder with prompt "选一个文件夹来备份论文知识库，云盘里的或移动硬盘里的都可以")'
    run = subprocess.run(["/usr/bin/osascript", "-e", 'tell application "System Events" to activate', "-e", script], capture_output=True, text=True, timeout=300)
    send({"id": mid, "type": "done", "path": run.stdout.strip().rstrip("/") or None})


def cloud_dir(root):
    if not os.path.isabs(root) or not os.path.isdir(root):
        raise RuntimeError("找不到备份文件夹，云盘可能没有打开：" + root)
    if os.path.dirname(root) == os.path.join(HOME, "Library/CloudStorage") and "/GoogleDrive" in root:
        root = next((p for p in (os.path.join(root, n) for n in MY_DRIVE) if os.path.isdir(p)), root)
    path = root if os.path.basename(root) == CLOUD_DIR else os.path.join(root, CLOUD_DIR)
    for sub in ("papers", "deleted"):
        os.makedirs(os.path.join(path, sub), exist_ok=True)
    return path


def cloud_file(root, name, folder="papers"):
    if not CLOUD_NAME.fullmatch(name):
        raise RuntimeError("文件名不合法")
    if name == "library.json":
        return os.path.join(cloud_dir(root), name)
    return os.path.join(cloud_dir(root), folder, name)


def listing(path):
    out = {}
    for name in os.listdir(path):
        if CLOUD_NAME.fullmatch(name):
            st = os.stat(os.path.join(path, name))
            out[name] = [st.st_mtime_ns // 1000, st.st_size]
    return out


def cloud_scan(mid, workdir, msg):
    path = cloud_dir(msg["root"])
    send({"id": mid, "type": "done", "dir": path, "papers": listing(os.path.join(path, "papers")), "deleted": listing(os.path.join(path, "deleted"))})


def cloud_read(mid, workdir, msg, folder="papers"):
    try:
        with open(cloud_file(msg["root"], msg["name"], folder), encoding="utf-8") as f:
            text = f.read()
    except FileNotFoundError:
        text = ""
    for i in range(0, len(text), 200000):  # 一条消息最多 1 MB
        send({"id": mid, "type": "delta", "text": text[i:i + 200000]})
    send({"id": mid, "type": "done"})


def cloud_read_deleted(mid, workdir, msg):
    cloud_read(mid, workdir, msg, "deleted")


def cloud_purge(mid, workdir, msg):
    """彻底删掉一篇：deleted 里的文件换成一个很小的记号，别的电脑同步时据此知道"""
    if len(msg["data"]) > 200:
        raise RuntimeError("不认识的请求")
    path = cloud_file(msg["root"], msg["name"], "deleted")
    with open(path + ".part", "w", encoding="utf-8") as f:
        f.write(msg["data"])
    os.replace(path + ".part", path)
    send({"id": mid, "type": "done"})


def cloud_write(mid, workdir, msg):
    path = cloud_file(msg["root"], msg["name"])
    part = "%s.%d-%s.part" % (path, os.getpid(), mid)
    with open(part, "w", encoding="utf-8") as f:  # 先写到旁边再换过去，中途断电也不会留下半个文件
        f.write(msg["data"])
    # 系统记的时间不够细，两台电脑几乎同时写会得到一样的时间，就分不清是谁写的。所以自己定，带一点随机的零头
    stamp = time.time_ns() - random.randrange(50_000_000)
    os.utime(part, ns=(stamp, stamp))
    mtime = os.stat(part).st_mtime_ns // 1000  # 换过去之前就记下，之后看到的可能已经是别的电脑写的了
    os.replace(part, path)
    send({"id": mid, "type": "done", "mtime": mtime})


def cloud_trash(mid, workdir, msg):
    """删论文时备份不真删，挪到 deleted 里"""
    path = cloud_file(msg["root"], msg["name"])
    if os.path.exists(path):
        target = cloud_file(msg["root"], msg["name"], "deleted")
        os.replace(path, target)
        os.utime(target)
    send({"id": mid, "type": "done"})


def cloud_reveal(mid, workdir, msg):
    subprocess.run(["/usr/bin/open", cloud_dir(msg["root"])], check=True, timeout=20)
    send({"id": mid, "type": "done"})


def translate(mid, workdir, msg):
    provider = msg.get("provider") or "claude"
    path = locate(mid, provider)
    if not path:
        return
    model = msg.get("model") or ""
    if model and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._\-\[\]]*", model):
        send({"id": mid, "type": "error", "code": "model", "message": "模型名不合法"})
        return
    _, command, parse = PROVIDERS[provider]
    with tempfile.TemporaryDirectory(dir=workdir) as job:
        cmd, text, env = command(path, model, msg, job)
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, cwd=job)
        with procs_lock:
            procs[mid] = proc
        err_tail = []
        drain = threading.Thread(target=lambda: err_tail.append(proc.stderr.read()[-2000:]), daemon=True)
        drain.start()
        result, state = None, {}
        try:
            proc.stdin.write(text.encode("utf-8"))
            proc.stdin.close()
            for line in proc.stdout:
                try:
                    event = json.loads(line)
                except ValueError:
                    continue
                new, result = parse(event, state)
                if new:
                    send({"id": mid, "type": "delta", "text": new})
                if result:
                    break  # 写完后它还要收尾近一秒，不等它，先把结果报回去
        except BrokenPipeError:
            pass
        if not result:
            proc.wait()
            drain.join(1)
        with procs_lock:
            cancelled = procs.pop(mid, None) is None
        if not cancelled:
            if result and "error" not in result:
                send({"id": mid, "type": "done", "stopReason": result["stop"], "usage": result.get("usage") or None})
            else:
                detail = (result or {}).get("error") or b"".join(err_tail).decode("utf-8", "replace").strip()
                code, message = classify(detail or "没有返回内容（退出码 %s）" % proc.wait(), provider)
                send({"id": mid, "type": "error", "code": code, "message": message[:500]})
        proc.stdout.read()  # 读完剩下的输出，它才能正常退出
        proc.wait()


def guarded(fn, mid, *args):
    try:
        fn(mid, *args)
    except Exception as e:  # noqa: BLE001 单个请求出错不能拖垮整个连接
        send({"id": mid, "type": "error", "code": "claude", "message": str(e) if isinstance(e, RuntimeError) else "调用本机程序失败：%s" % e})


HANDLERS = {
    "status": status, "translate": translate, "setup": setup, "login": login, "logout": logout, "cloud-places": cloud_places, "cloud-pick": cloud_pick,
    "cloud-scan": cloud_scan, "cloud-read": cloud_read, "cloud-write": cloud_write, "cloud-trash": cloud_trash, "cloud-reveal": cloud_reveal, "cloud-read-deleted": cloud_read_deleted, "cloud-purge": cloud_purge,
}


def cancel(mid):
    with procs_lock:
        proc = procs.pop(mid, None)
    if proc:
        proc.terminate()
    if streams is not None:
        send({"id": mid, "type": "cancelled"})  # 让等着回答的那个请求结束


class Bridge(http.server.BaseHTTPRequestHandler):
    """Safari 里的 Refract 每问一次就是一个 POST，内容和 Native Messaging 的消息一样；回答一行一条，到 done 或 error 为止。

    这个端口本机上的任何网页都能连，所以只认 Safari 插件发来的请求：
      Origin 是 safari-web-extension://  网页的 Origin 是它自己的网址，脚本改不了
      带着 X-Refract                     网页要带这个，浏览器会先来问（OPTIONS）；对它们不回允许，请求就发不出来
      Host 是 127.0.0.1                  防止别的域名被解析到本机后冒充
    """

    workdir = ""

    def allowed(self):
        return (self.headers.get("Origin") or "").startswith("safari-web-extension://") and self.headers.get("Host") in ("127.0.0.1:%d" % PORT, "localhost:%d" % PORT)

    def head(self, code):
        self.send_response(code)
        if self.allowed():
            self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
            self.send_header("Access-Control-Allow-Headers", "content-type, x-refract")
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def do_OPTIONS(self):
        self.head(204 if self.allowed() else 403)

    def do_POST(self):
        if not self.allowed() or not self.headers.get("X-Refract"):
            return self.head(403)
        try:
            msg = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode("utf-8"))
            mid, kind = msg["id"], msg["type"]
        except (ValueError, KeyError, TypeError):
            return self.head(400)
        self.head(200)
        if kind == "cancel":
            return cancel(mid)
        if kind not in HANDLERS:
            return self.wfile.write(json.dumps({"id": mid, "type": "error", "code": "old-host", "message": "连接程序不认识这个请求"}).encode("utf-8") + b"\n")
        waiting = streams[mid] = queue.Queue()
        threading.Thread(target=guarded, args=(HANDLERS[kind], mid, self.workdir, msg), daemon=True).start()
        try:
            while True:
                answer = waiting.get()
                self.wfile.write(json.dumps(answer, ensure_ascii=False).encode("utf-8") + b"\n")
                self.wfile.flush()
                if answer.get("type") != "delta":
                    break
        except OSError:
            cancel(mid)  # 插件那边已经断开
        finally:
            del streams[mid]

    def log_message(self, *args):
        pass


def serve():
    global streams
    streams = {}
    try:
        server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Bridge)
    except OSError:
        sys.exit("连接程序已经在运行了（端口 %d 被占用）" % PORT)
    print("Refract 的连接程序正在运行，Safari 里可以用了。关掉这个窗口或者按 Control-C 就停。", flush=True)
    with tempfile.TemporaryDirectory(prefix="paper-translator-") as Bridge.workdir:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


def main():
    if sys.argv[1:] == ["--serve"]:
        return serve()
    with tempfile.TemporaryDirectory(prefix="paper-translator-") as workdir:
        while True:
            msg = receive()
            if msg is None:
                break
            mid, kind = msg.get("id"), msg.get("type")
            if kind == "cancel":
                cancel(mid)
            elif kind in HANDLERS:
                threading.Thread(target=guarded, args=(HANDLERS[kind], mid, workdir, msg), daemon=True).start()
            else:
                send({"id": mid, "type": "error", "code": "old-host", "message": "连接程序不认识这个请求"})
        with procs_lock:
            left = list(procs.values())
        for proc in left:
            proc.terminate()


if __name__ == "__main__":
    main()
