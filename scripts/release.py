#!/usr/bin/env python3
"""生成要发布的两个文件：python3 scripts/release.py <输出文件夹>

refract-<版本>.zip  插件、连接程序和说明
install.sh          连接程序的安装脚本，host.py 和 setup.command 已经放在里面，一行命令就能装
"""
import json
import os
import pathlib
import stat
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
SKIP = {".git", ".github", ".gitignore", "scripts", "tests", "build", "test-results", ".local"}


def installer():
    text = (ROOT / "native-host/install.sh").read_text(encoding="utf-8")
    start, end = text.index("# >>> files"), text.index("# <<< files")
    parts = ["put_files() {"]
    for name in ("host.py", "setup.command"):
        body = (ROOT / "native-host" / name).read_text(encoding="utf-8")
        mark = "REFRACT_" + name.replace(".", "_").upper()
        assert mark not in body and body.endswith("\n")
        parts.append('  cat > "$1/%s" <<\'%s\'\n%s%s' % (name, mark, body, mark))
    return text[:start] + "\n".join(parts) + "\n}\n" + text[end + len("# <<< files\n"):]


def main(out):
    out = out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    version = json.loads((ROOT / "extension/manifest.json").read_text(encoding="utf-8"))["version"]
    (out / "install.sh").write_text(installer(), encoding="utf-8")
    top = "refract-%s" % version
    with zipfile.ZipFile(out / (top + ".zip"), "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for f in sorted(ROOT.rglob("*")):
            rel = f.relative_to(ROOT)
            if f.is_dir() or out in f.parents or rel.parts[0] in SKIP or f.name in ("social.png", ".DS_Store") or f.suffix == ".pyc":
                continue
            info = zipfile.ZipInfo("%s/%s" % (top, rel), (2026, 1, 1, 0, 0, 0))
            info.external_attr = (stat.S_IFREG | (0o755 if os.access(f, os.X_OK) else 0o644)) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, f.read_bytes())
    for f in sorted(out.iterdir()):
        print(f.name, f.stat().st_size)


if __name__ == "__main__":
    main(pathlib.Path(sys.argv[1]))
