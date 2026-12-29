#!/bin/bash
# 在 Mac 上测试 Safari 里能不能用：bash scripts/safari-test.sh
#
# 1. 把 extension/ 和自测页（tests/safari/）拼成 build/safari/，由你在 Safari 里作为临时扩展加载
# 2. 自测页把插件用到的接口逐个试一遍，报告自动存到 test-results/<时间>/report.json
#
# 只做第 1 步：bash scripts/safari-test.sh --build
# 跑完再问几个要用眼睛看的问题，答案存到 manual.txt：bash scripts/safari-test.sh --manual
set -u
cd "$(dirname "$0")/.."
ROOT=$PWD
BUILD=$ROOT/build/safari
OUT=$ROOT/test-results/$(date +%Y%m%d-%H%M%S)

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

# ---------- 拼出测试用的插件 ----------
# 原地更新，不删掉重建：Safari 里已经加载的临时扩展和它存的设置（API key）还能接着用
mkdir -p "$BUILD/selftest"
rsync -a --delete --exclude selftest/ extension/ "$BUILD/"
STAMP=$(date +%Y%m%d-%H%M%S)
cp tests/safari/selftest.html "$BUILD/selftest/"
sed "s/__STAMP__/$STAMP/" tests/safari/selftest.js > "$BUILD/selftest/selftest.js"
# Safari 的临时扩展每次重新加载都会丢掉设置。把接口地址和 key 写在 .local/settings.json（不进 git），自测页会替你填回去
SAVED=$ROOT/.local/settings.json
if [ ! -f "$SAVED" ]; then
  mkdir -p "$ROOT/.local"
  printf '{\n  "provider": "openai",\n  "baseUrl": "https://…/v1",\n  "apiKey": "",\n  "model": ""\n}\n' > "$SAVED"
  echo "想让设置在重新加载后自动填回去，就把接口地址、key 和模型名写进 $SAVED"
fi
cp "$SAVED" "$BUILD/selftest/settings.json"
# 设置页顶上加一个去自测页的链接，别的都和 extension/ 一样
python3 - "$BUILD/options/options.html" <<'PY'
import pathlib, sys
f = pathlib.Path(sys.argv[1])
link = '<body>\n  <a data-raw href="../selftest/selftest.html" style="display:block;padding:14px;background:#2447ff;color:#fff;text-align:center;font-size:16px">打开兼容性自测</a>'
text = f.read_text(encoding="utf-8")
assert text.count("<body>") == 1
f.write_text(text.replace("<body>", link), encoding="utf-8")
PY
[ $? -eq 0 ] || { echo "没能生成 $BUILD"; exit 1; }
echo "测试用的插件在 $BUILD"
[ "${1:-}" = --build ] && exit 0

if [ "$(uname)" != Darwin ]; then
  echo "这一步要在 Mac 上运行（需要 Safari）。"
  exit 1
fi

# ---------- 记下环境 ----------
mkdir -p "$OUT"
SAFARI=$(defaults read /Applications/Safari.app/Contents/Info CFBundleShortVersionString 2>/dev/null || echo 0)
{
  echo "date:    $(date)"
  echo "commit:  $(git rev-parse --short HEAD 2>/dev/null) $(git status --porcelain 2>/dev/null | grep -q . && echo '(有没提交的修改)')"
  echo "macOS:   $(sw_vers -productVersion) ($(sw_vers -buildVersion)) $(uname -m)"
  echo "Safari:  $SAFARI"
  echo "Xcode:   $(xcodebuild -version 2>/dev/null | tr '\n' ' ' || true)"
  echo "python3: $(python3 --version 2>&1)"
} | tee "$OUT/env.txt"

if [ "${SAFARI%%.*}" -lt 18 ]; then
  say "这台 Mac 的 Safari 是 $SAFARI。临时加载扩展要 Safari 18（macOS 15）以上。"
  echo "请把 $OUT/env.txt 发回来，换用 Xcode 打包的办法。"
  exit 1
fi

# ---------- 等自测页的报告 ----------
python3 tests/safari/collect.py "$OUT/report.json" &
COLLECTOR=$!
# Safari 不能自己启动连接程序，测试时替你开着
python3 native-host/host.py --serve 2>/dev/null &
HOST=$!
trap 'kill $COLLECTOR $HOST 2>/dev/null' EXIT

say "请在 Safari 里做这几步："
cat <<EOF
  1. Safari › 设置 › 高级：勾上“显示网页开发者功能”
  2. Safari › 设置 › 开发者：点“添加临时扩展…”，选这个文件夹（已经在访达里选中）：
       $BUILD
     上次加载的还在的话不用再添加：在扩展列表里把 Refract 关掉再打开（或者退出 Safari 重新添加），让它用上新的代码
  3. Safari › 设置 › 扩展 › Refract：勾上它，点“编辑网站…”（Edit Websites…），
     把右下角的“访问其他网站时”（When visiting other websites）设成“允许”（Allow）
  4. 设置页一般会自己打开；没有的话，在 Safari › 设置 › 扩展 › Refract 里点“设置”
  5. 点设置页顶上蓝色的“打开兼容性自测”，等它跑完（会自动开关几个标签页，一分钟以内）

  哪一步做不了（比如没有那个按钮、扩展加载报错），直接按回车，下面可以写下看到了什么。
EOF
open -R "$BUILD/manifest.json"
open -a Safari

echo
echo "等报告中，最多 20 分钟。按回车跳过。"
for _ in $(seq 1 1200); do
  if [ -s "$OUT/report.json" ]; then
    sleep 1
    grep -q "\"stamp\": \"$STAMP\"" "$OUT/report.json" && break
    # Safari 会一直用加载扩展时读到的文件，磁盘上改了它不知道
    mv "$OUT/report.json" "$OUT/report-old-code.json"
    say "收到的报告是旧代码跑出来的：Safari 还没有重新加载这个扩展。"
    echo "请在 Safari › 设置 › 开发者 里把 Refract 这个临时扩展移除，再“添加临时扩展…”选同一个文件夹；"
    echo "或者退出 Safari 重新打开再添加。然后重新打开自测页。继续等新的报告……"
  fi
  read -r -t 1 && break
done
sleep 1

if [ -s "$OUT/report.json" ]; then
  say "收到报告："
  python3 - "$OUT/report.json" <<'PY'
import json, sys
r = json.load(open(sys.argv[1], encoding="utf-8"))
print("  ", r["ua"])
print("  ", "  ".join("%s %d" % kv for kv in r["summary"].items()))
for x in r["results"]:
    if x["status"] in ("fail", "warn"):
        print("   %-4s %s / %s: %s" % (x["status"], x["group"], x["name"], x["detail"]))
sys.exit(1 if r["summary"]["fail"] else 0)
PY
  FAILED=$?
else
  FAILED=1
  say "没有收到报告。"
  echo "自测页跑完了但没发过来的话，点页面上的“下载报告”，把 report.json 放进 $OUT/"
fi

if [ "${1:-}" = --manual ]; then
# ---------- 要用眼睛看的 ----------
say "再看几件自测页测不了的事。每条答 y（正常）、n（不正常）或 s（没试），后面可以接着写看到了什么。"
echo "（这个脚本运行期间，本机连接程序一直开着，Claude Code 可以用。脚本结束它就停了。）"
: > "$OUT/manual.txt"
n=0
while IFS= read -r q <&3; do
  n=$((n + 1))
  printf '\n%d. %s\n   > ' "$n" "$q"
  IFS= read -r a
  printf '%d. %s\n   %s\n' "$n" "$q" "$a" >> "$OUT/manual.txt"
done 3<<'EOF'
工具栏上有 Refract 的图标；右键点它，菜单里有“选择模型和设置”“打开知识库”“翻译这个页面”
打开 https://arxiv.org/abs/1706.03762 点图标：打开了知识库页面，页面显示正常
设置页里选“Claude Code”：显示“已登录，可以用”。选好它，后面几条都用它翻译
打开 https://arxiv.org/pdf/1706.03762 点图标：旁边开了新标签页，里面显示出这篇 PDF
上一条的阅读页开始翻译，译文出现在原来的位置，版式没有乱
再点一次图标，能在原文和译文之间切换
打开 https://arxiv.org/html/1706.03762 点图标：开了一个新标签页并开始翻译网页
点译文里的一个引用（比如 [1]）或者作者名：旁边弹出介绍
知识库页面里能看到刚才读过的论文，点它能重新打开
还有别的不对劲的地方吗（没有就直接回车）
EOF
fi

say "测完了。想接着用本机的 Claude Code，另开一个终端运行：python3 $ROOT/native-host/host.py --serve"
say "结果在："
echo "  $OUT"
ls "$OUT"
[ "$FAILED" = 0 ] && say "自测全部通过。" || say "自测没有全部通过，见上面。"
exit "$FAILED"
