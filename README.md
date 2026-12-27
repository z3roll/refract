<p align="center">
  <img src="extension/icons/128.png" alt="Refract 图标" width="96" height="96">
</p>

<h1 align="center">Refract</h1>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/refract/ldlnjccmiiadjoecjpkbinhbkjlkbdmo"><img src="https://img.shields.io/badge/Chrome%20应用商店-安装-3a6cff?style=flat-square&logo=googlechrome&logoColor=white" alt="从 Chrome 应用商店安装"></a>
  <a href="https://github.com/z3roll/refract/releases/latest"><img src="https://img.shields.io/github/v/release/z3roll/refract?style=flat-square&color=3a6cff&label=release" alt="release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-19c3f5?style=flat-square" alt="MIT 许可证"></a>
  <img src="https://img.shields.io/badge/Chrome-116%2B-3a6cff?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome 116+">
  <img src="https://img.shields.io/badge/界面-简体%20·%20繁體%20·%20English-19c3f5?style=flat-square" alt="UI languages">
</p>

<p align="center">
  <a href="#快速开始"><b>快速开始</b></a> ·
  <a href="#为什么用-refract"><b>为什么用它</b></a> ·
  <a href="#看看效果"><b>看看效果</b></a> ·
  <a href="#支持哪些论文"><b>支持哪些论文</b></a> ·
  <a href="#隐私"><b>隐私</b></a> ·
  <a href="README.en.md"><b>English</b></a>
</p>

<br>

**Refract 是一个读论文的 Chrome 插件。** 点一下图标，整篇论文变成中文，版面不变。引用和作者点一下就有介绍，有没有公开代码和数据集，它自动帮你找好。

<img src="docs/images/compare-zh-CN.webp" alt="同一页论文，左边是英文原文，右边是中文译文，版面一致">

<p align="center"><sub>同一页，左边原文，右边译文。双栏、图表、代码和引用都在原来的位置。再点一次图标就切回原文。</sub></p>

## 为什么用 Refract

- **整篇翻译，版面不变。** 网页和 PDF 都行，公式、图表、代码、引用编号原样保留。不用来回对照两个窗口。
- **御三家套餐直接用。** 本机登录的 Claude、ChatGPT、Gemini（Antigravity）拿来就用，不用另外买 API。也支持任何 OpenAI 标准接口：DeepSeek、OpenRouter、Ollama 等。
- **译一次，一直在，几乎不占地方。** 23 页的论文，全部译文只有 **58 KB**，而它的 PDF 有 0.9 MB。下次打开直接显示，不再花 token。
- **引用点开就看。** 那篇讲了什么、这里为什么引用它，不用翻到最后找 [27]，也不用另开网页搜。
- **作者点开就看。** 单位、引用数、h 指数、代表作，还有主页和 Google Scholar。
- **自动找代码和数据集。** 论文公开了就标出来，点一下跳到原文里说到它的那句话。顺带标好 CCF、CORE 级别和发表的会议。
- **省 token。** 看到哪页译到哪页，提前译好下一页，没看到的先不译；想要整篇，在工具栏切到“译全文”。译过的不会再花第二次。
- **云端同步。** 选一个云盘文件夹（iCloud、Google Drive、OneDrive、Dropbox），论文、译文、笔记和标签自动存进去，几台电脑读到的是同一个文献库。目前支持 macOS。
- **数据随时带走。** 整个文献库一键导出成压缩包，一篇一个 Markdown 文件，不装插件也能看；换电脑时导入就回来。

<img src="docs/images/numbers-zh-CN.webp" alt="58 KB 存下一篇 23 页论文的全部译文；三家套餐加 OpenAI 标准接口；17 个来源实测能译；8 种译文语言">

| 读一篇英文论文 | 以前 | 用 Refract |
| --- | --- | --- |
| 看懂正文 | 复制一段，切到翻译，再回来找刚才看到哪 | 译文就在原来的位置 |
| 看懂一处引用 | 翻到文末找编号，再去搜标题和摘要 | 点一下 |
| 了解作者 | 另开网页搜名字，还要分辨同名的人 | 点一下 |
| 找代码和数据集 | 全文搜 github、dataset | 标签直接告诉你有没有 |
| 过几天再看 | 重新翻译一遍 | 存着，打开就是 |

## 看看效果

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/images/cite-zh-CN.webp" alt="点击引用后，右侧介绍被引论文">
<h3>点引用，知道它为什么在这里</h3>
<p>先看这篇讲了什么，再看本文为什么引用它。感兴趣就添加到文献库，选好文件夹，想读的时候再翻译。</p>
</td>
<td width="50%" valign="top">
<img src="docs/images/author-zh-CN.webp" alt="点击作者后，右侧显示单位、引用数、研究方向和代表作">
<h3>点作者，知道这是谁</h3>
<p>单位、引用数、研究方向和代表作一眼看完，主页和 Google Scholar 直接跳过去。</p>
</td>
</tr>
<tr>
<td colspan="2" align="center">
<img src="docs/images/code-zh-CN.webp" width="50%" alt="点击 Code 标签旁的箭头，跳到原文里说到代码的那句话">
<h3>有没有开源，标签直接告诉你</h3>
<p>自动标出公开的代码和数据集、CCF 和 CORE 级别、会议和年份。点标签还能筛选整个文献库。</p>
</td>
</tr>
</table>

<img src="docs/images/library-zh-CN.webp" alt="知识库：左边选文件夹，中间是论文清单，右边是选中那篇的详情和笔记">

<p align="center"><b>读过的论文，都在一张清单里。</b>左边选文件夹，右边看论文，每篇一行，按作者、年份、标签排序和筛选。<br>边读边记笔记，一键复制 BibTeX。支持多级文件夹、回收站、云盘备份，也能导出成 Markdown。</p>

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/images/lineage-zh-CN.webp" alt="引用脉络：论文按年份排列，弧线连着引用关系">
<h3>谁引用了谁，按年份排开</h3>
<p>一个方向是怎么一步步走过来的，看弧线就知道。停在一篇上，只亮它引用的和引用它的。</p>
</td>
<td width="50%" valign="top">
<img src="docs/images/missing-zh-CN.webp" alt="值得补充：被文献库里多篇论文共同引用、但还没有收的文献">
<h3>还漏了哪几篇，它告诉你</h3>
<p>你的论文反复引用、文献库里却没有的文献，按次数排好，点“添加”就收进来。</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/images/models-zh-CN.webp" alt="设置页：Claude Code、ChatGPT、Antigravity 都已登录，另有 OpenAI 兼容接口">
<h3>四种模型来源，随时换</h3>
<p>看论文时点工具栏上的模型名就能换，译好的部分不动，没译的用新模型。</p>
</td>
<td width="50%" valign="top">
<img src="docs/images/usage-zh-CN.webp" alt="用量分析：总数和每天的柱状图">
<h3>花了多少，清清楚楚</h3>
<p>按天、模型、用途和论文看 token。例如上面这篇 23 页的论文，用 Claude Sonnet 打开后先译开头几页，约 1.1 万 token。</p>
</td>
</tr>
</table>

## 支持哪些论文

下面 17 个来源都用真实论文测过（2026 年 12 月）：

| 类型 | 来源 |
| --- | --- |
| **网页全文** | arXiv（HTML 版）、ar5iv、Nature 系列、Springer、BMC、PLOS、Frontiers、PubMed Central、Distill |
| **PDF** | arXiv、ACL Anthology、CVF（CVPR、ICCV）、NeurIPS、PMLR（ICML、AISTATS）、USENIX、JMLR、IJCAI、NDSS |
| **出版社在线阅读页** | IEEE Xplore、ACM、Wiley 做过专门适配，需要你自己有访问权限 |
| **电脑里的 PDF** | 用 Chrome 打开就能译 |

## 快速开始

**1. 安装**　打开 [Chrome 应用商店里的 Refract](https://chromewebstore.google.com/detail/refract/ldlnjccmiiadjoecjpkbinhbkjlkbdmo)，点“添加至 Chrome”。以后有新版会自动更新。

**2. 选模型**　设置页会自动打开，选一种来源：

| 来源 | 需要什么 | 系统 |
| --- | --- | --- |
| **Claude Code** | Claude 套餐 | macOS |
| **ChatGPT**（Codex） | ChatGPT 套餐 | macOS |
| **Gemini**（Antigravity） | Google 账号，[注意使用条款](docs/guide.md#选择翻译模型) | macOS |
| **OpenAI 标准接口** | 接口地址和 API key | 不限 |

打开[这篇论文](https://arxiv.org/pdf/2403.03507)，点工具栏上的 Refract 图标试试。

<details>
<summary><b>打不开应用商店？从 GitHub 下载安装</b></summary>

<br>

1. 到 [Releases](https://github.com/z3roll/refract/releases/latest) 下载最新的 `refract-….zip` 并解压，放到一个不会移动的位置。
2. 打开 `chrome://extensions`，打开右上角的“开发者模式”，点“加载已解压的扩展程序”，选解压出来的 `extension` 文件夹。

这样装的不会自动更新，更新方法见下面的“更新到新版本”。

</details>

<details>
<summary><b>让 AI Agent 帮你装（复制这段话给 Claude Code、Codex 等）</b></summary>

<br>

```text
帮我在这台电脑上安装 Chrome 插件 Refract：https://github.com/z3roll/refract

请按顺序做，每一步做完告诉我结果：
1. 先问我 Chrome 里有没有装过 Refract。没装过，就让我打开 https://chromewebstore.google.com/detail/refract/ldlnjccmiiadjoecjpkbinhbkjlkbdmo ，自己点“添加至 Chrome”。从商店装过的会自动更新，跳过这一步。以前从 GitHub 下载安装的，从 https://github.com/z3roll/refract/releases/latest 下载最新的 refract-版本号.zip，覆盖原来文件夹里的同名文件，不要删除别的东西，再让我在 chrome://extensions 里点 Refract 卡片上的圆形箭头。千万不要让我先移除插件，那样会清空文献库。
2. 如果是 macOS，问我想用哪种模型。想用已有的 Claude、ChatGPT 或 Antigravity 套餐，就下载 https://github.com/z3roll/refract/releases/latest/download/install.sh ，先读一遍，用一两句话告诉我它会做什么，我同意后再运行它，不要用 sudo。用 API key 的跳过这一步。
3. 提醒我在自动打开的设置页里选模型。登录和填 API key 都由我自己做，不要让我把密码或 key 发给你。
4. 让我打开 https://arxiv.org/pdf/2403.03507 ，点一下 Refract 图标，确认能翻译。
```

</details>

<details>
<summary><b>用本机的 Claude、ChatGPT 或 Gemini，要多装一个连接程序（用 API key 的可以跳过）</b></summary>

<br>

浏览器插件不能直接运行本机程序，需要装一个很小的连接程序，自动备份到云盘文件夹也靠它。每台电脑装一次就行。

打开“终端”，粘贴下面这行，按回车：

```bash
 curl -fsSL https://github.com/z3roll/refract/releases/latest/download/install.sh | bash
```

不用管在哪个文件夹，不需要管理员密码，也不用先装别的东西。设置页会自动发现它，再带你完成官方程序的安装和登录。登录在官方页面里进行，Refract 不读取也不保存你的账号凭据。

它只写你自己的用户目录，平时不在后台运行，Chrome 用到时才启动。想先看看它做什么，可以读[安装脚本](native-host/install.sh)。

卸载：

```bash
 curl -fsSL https://github.com/z3roll/refract/releases/latest/download/install.sh | bash -s -- --uninstall
```

</details>

<details>
<summary><b>更新到新版本</b></summary>

<br>

**从应用商店装的**：Chrome 会自动更新。新版要先通过商店审核，会比 GitHub 上晚一些。

**从 GitHub 下载安装的**：用新版的文件覆盖原来的文件夹，在 `chrome://extensions` 里点 Refract 卡片上的圆形箭头，再刷新已打开的论文。文献库和设置都会留着。不要先移除插件，移除会清空本机的文献库。

**想从 GitHub 版换成商店版**：Chrome 把它们当成两个插件，文献库各存各的，要先搬过去：

1. 在原来那个的设置页 →“文献库与备份”→“手动导出、导入和清空”里，点“导出全部论文”。
2. 装好商店版，在它的同一个位置点“从文件导入”，选刚才那个压缩包。
3. 在商店版里重新选好模型。设置和 API key 不会跟着导出。
4. 确认论文和笔记都在，再移除原来那个。

</details>

## 怎么用

| 你想 | 这样做 |
| --- | --- |
| 翻译一篇论文 | 打开论文的 PDF 或 HTML 全文，点图标，译文在新标签页里打开 |
| 一次译完整篇 | 把工具栏上的“按需译”切到“译全文” |
| 切换原文和译文 | 在译文页再点一次图标，或点工具栏上的“译文 / 原文” |
| 了解一篇引用 | 鼠标停上去看简介，点一下看介绍和引用理由 |
| 收藏一篇引用 | 点“添加到文献库”，选文件夹。打开后点“译文”才开始翻译 |
| 看一位作者 | 点作者名 |
| 记笔记 | 选中一段话，点工具栏上的笔记，会连页码一起引进去 |
| 换模型 | 点工具栏上的模型名 |
| 找一篇读过的 | 左侧文献库，搜标题、标签或概念，`SIGIR 2023` 和 `SIGIR'23` 都认 |
| 引用一篇论文 | 在论文的“⋯”里选“复制 BibTeX”，在知识库里可以多选一起复制 |
| 把 Zotero 搬过来 | 设置 →“文献库与备份”→“从 Zotero 导入”，文件夹和论文信息一起过来 |
| 打开知识库 | 在摘要页或非论文页面点图标 |

备份、换电脑、回收站和标签规则，见[详细说明](docs/guide.md)。

## 隐私

- **没有服务器，没有统计。** 论文正文只发给你选的模型服务。
- **文献库在你自己的电脑上。** 自动备份只写进你指定的文件夹。
- **密钥只留在本机。** API key 以明文存在 Chrome 的扩展存储里，网页读不到，也不进备份和导出。
- **只在你点图标后处理当前页面。** 查作者、引用和会议级别时，会把论文的标题、编号或作者名发给 OpenAlex、Semantic Scholar、Crossref、arXiv、Wikidata 和 ORCID。
- **不执行论文里的指令。** 模型只能输出文字，不能读写文件、运行命令或上网。

完整的说明见 [PRIVACY.md](PRIVACY.md#隐私说明)。

## 许可证和致谢

代码以 [MIT 许可证](LICENSE)开源，第三方内容各自的许可见 [THIRD_PARTY.md](THIRD_PARTY.md)。

PDF 解析使用 [PDF.js](https://mozilla.github.io/pdf.js/)。会议级别整理自 [CCF 推荐目录](https://www.ccf.org.cn/)、[CCFrank4dblp](https://github.com/WenyanLiu/CCFrank4dblp)、[ICORE](https://portal.core.edu.au/conf-ranks/) 和 [ccfddl](https://ccfddl.com/)。论文信息来自 [OpenAlex](https://openalex.org/)、[Semantic Scholar](https://www.semanticscholar.org/)、[Crossref](https://www.crossref.org/) 和 [arXiv](https://arxiv.org/)。

<sub>截图里的论文是 <a href="https://arxiv.org/abs/2403.03507">GaLore</a>（Zhao 等，CC BY 4.0），译文由 Claude 生成。文献库、用量和登录状态是示例。Claude、ChatGPT、Gemini 是各自公司的商标，Refract 和它们没有从属关系。</sub>
