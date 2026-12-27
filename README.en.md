<p align="center">
  <img src="extension/icons/128.png" alt="Refract icon" width="96" height="96">
</p>

<h1 align="center">Refract</h1>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/refract/ldlnjccmiiadjoecjpkbinhbkjlkbdmo"><img src="https://img.shields.io/badge/Chrome%20Web%20Store-install-3a6cff?style=flat-square&logo=googlechrome&logoColor=white" alt="Install from the Chrome Web Store"></a>
  <a href="https://github.com/z3roll/refract/releases/latest"><img src="https://img.shields.io/github/v/release/z3roll/refract?style=flat-square&color=3a6cff&label=release" alt="release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-19c3f5?style=flat-square" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Chrome-116%2B-3a6cff?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome 116+">
  <img src="https://img.shields.io/badge/UI-English%20·%20简体%20·%20繁體-19c3f5?style=flat-square" alt="UI languages">
</p>

<p align="center">
  <a href="#quick-start"><b>Quick start</b></a> ·
  <a href="#why-refract"><b>Why Refract</b></a> ·
  <a href="#see-it-work"><b>See it work</b></a> ·
  <a href="#where-it-works"><b>Where it works</b></a> ·
  <a href="#privacy"><b>Privacy</b></a> ·
  <a href="README.md"><b>简体中文</b></a>
</p>

<br>

**Refract is a Chrome extension for reading papers.** Click the icon and the whole paper is in your language, with the same layout. Click any citation or author to learn more, and see at a glance whether the code and data are public.

<img src="docs/images/compare-en.webp" alt="The same page side by side: English on the left, Chinese on the right, identical layout">

<p align="center"><sub>The same page, original and translated. Columns, figures, code and citations stay where they were. Click again to switch back.</sub></p>

## Why Refract

- **Full translation, same layout.** Works on web pages and PDFs. Equations, figures, code and citation marks stay as they are, so there's no second window to compare against.
- **Use the plan you already pay for.** Claude, ChatGPT and Gemini (Antigravity) work through your own local sign-in, with no API key to buy. Any OpenAI-compatible API works too: DeepSeek, OpenRouter, Ollama and others.
- **Translate once, keep it in almost no space.** The full translation of a 23-page paper is **58 KB**. Its PDF is 0.9 MB. Reopen it any time without spending another token.
- **Click a citation.** See what that paper is about and why it's cited right here, without scrolling to [27] or opening a search tab.
- **Click an author.** Affiliation, citations, h-index, top papers, homepage and Google Scholar.
- **Finds code and data for you.** Papers with public code or datasets are labelled, and one click takes you to the sentence that says so. Venue, CCF and CORE ranks come along too.
- **Easy on tokens.** Refract translates the page you're on, gets the next one ready and leaves the rest until you get there. Want it all? Switch to “Full” in the toolbar. Nothing is ever translated twice.
- **Cloud sync.** Pick a cloud folder (iCloud, Google Drive, OneDrive or Dropbox) and your papers, translations, notes and labels are saved there automatically, so every computer sees the same library. macOS for now.
- **Your data stays yours.** Export the whole library as a zip with one Markdown file per paper, readable without the extension, and import it on another computer.

<img src="docs/images/numbers-en.webp" alt="58 KB for a fully translated 23-page paper; three plans plus any OpenAI-compatible API; 17 tested sources; 8 target languages">

| Reading a paper | Before | With Refract |
| --- | --- | --- |
| The text itself | Copy a paragraph, switch to a translator, find your place again | It's translated where it stands |
| A citation | Scroll to the end, then search for the title and abstract | One click |
| An author | Search the name and rule out namesakes | One click |
| Code and data | Search the text for "github" and "dataset" | A label tells you |
| Coming back a week later | Translate it all again | It's still there |

## See it work

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/images/cite-en.webp" alt="Clicking a citation introduces the cited paper">
<h3>Know why a paper is cited</h3>
<p>What it's about first, then why it's cited here. Add it to a folder in your library and translate it when you want to read it.</p>
</td>
<td width="50%" valign="top">
<img src="docs/images/author-en.webp" alt="Clicking an author shows affiliation, citations, topics and top papers">
<h3>Know who wrote it</h3>
<p>Affiliation, citations, research areas and top papers in one panel, with links to the homepage and Google Scholar.</p>
</td>
</tr>
<tr>
<td colspan="2" align="center">
<img src="docs/images/code-en.webp" width="50%" alt="Clicking the arrow next to Code jumps to the sentence that mentions it">
<h3>Is the code public? Look at the label</h3>
<p>Code, datasets, CCF and CORE ranks, venue and year are labelled automatically. Click a label to filter your whole library.</p>
</td>
</tr>
</table>

<img src="docs/images/library-en.webp" alt="Knowledge base with folders on the left, a paper list in the middle, and details and notes on the right">

<p align="center"><b>Everything you've read, in one list.</b> Pick a folder on the left and see its papers, one line each. Sort and filter by author, year or label.<br>Take notes as you read and copy BibTeX in one click. Nested folders, a recycle bin, cloud-folder backup and Markdown export are all included.</p>

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/images/lineage-en.webp" alt="Papers ordered by year, with arcs connecting citations">
<h3>Who cites whom, year by year</h3>
<p>Follow the arcs to see how a field got here. Point at a paper to light up what it cites and what cites it.</p>
</td>
<td width="50%" valign="top">
<img src="docs/images/missing-en.webp" alt="References shared by several papers in the library that haven't been added yet">
<h3>See which papers you're missing</h3>
<p>References that your papers keep citing but your library doesn't have, sorted by count. Click Add to save one.</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/images/models-en.webp" alt="Settings page with Claude Code, ChatGPT and Antigravity signed in, plus an OpenAI-compatible API">
<h3>Four model sources, switch any time</h3>
<p>Click the model name in the toolbar while reading. What's translated stays; the rest uses the new model.</p>
</td>
<td width="50%" valign="top">
<img src="docs/images/usage-en.webp" alt="Usage page with totals and a daily chart">
<h3>Know what it costs</h3>
<p>Tokens by day, model, purpose and paper. Opening the 23-page paper above and translating its first pages took about 11,000 tokens with Claude Sonnet.</p>
</td>
</tr>
</table>

## Where it works

These 17 sources were tested with real papers in December 2026:

| Type | Sources |
| --- | --- |
| **Full text on the web** | arXiv (HTML), ar5iv, Nature journals, Springer, BMC, PLOS, Frontiers, PubMed Central, Distill |
| **PDF** | arXiv, ACL Anthology, CVF (CVPR, ICCV), NeurIPS, PMLR (ICML, AISTATS), USENIX, JMLR, IJCAI, NDSS |
| **Publishers' online readers** | IEEE Xplore, ACM and Wiley have dedicated support; you need your own access |
| **PDFs on your computer** | Open them in Chrome |

## Quick start

**1. Install.** Open [Refract in the Chrome Web Store](https://chromewebstore.google.com/detail/refract/ldlnjccmiiadjoecjpkbinhbkjlkbdmo) and click "Add to Chrome". New versions install themselves.

**2. Pick a model.** The settings page opens by itself:

| Source | You need | System |
| --- | --- | --- |
| **Claude Code** | A Claude plan | macOS |
| **ChatGPT** (Codex) | A ChatGPT plan | macOS |
| **Gemini** (Antigravity) | A Google account; check [its terms](https://antigravity.google/terms) first | macOS |
| **OpenAI-compatible API** | An endpoint and an API key | Any |

Open [this paper](https://arxiv.org/pdf/2403.03507) and click the Refract icon to try it.

<details>
<summary><b>Can't open the store? Install from GitHub</b></summary>

<br>

1. Download the latest `refract-….zip` from [Releases](https://github.com/z3roll/refract/releases/latest), unzip it, and keep the folder somewhere it won't move.
2. Open `chrome://extensions`, turn on Developer mode, click "Load unpacked" and choose the `extension` folder.

A copy installed this way doesn't update by itself. See "Updating" below.

</details>

<details>
<summary><b>Let an AI agent set it up (copy this into Claude Code, Codex or similar)</b></summary>

<br>

```text
Install the Chrome extension Refract on this computer: https://github.com/z3roll/refract

Do these in order and tell me the result of each step:
1. Ask whether Refract is already in my Chrome. If not, have me open https://chromewebstore.google.com/detail/refract/ldlnjccmiiadjoecjpkbinhbkjlkbdmo and click "Add to Chrome" myself. If I installed it from the store, it updates itself, so skip this step. If I installed it from GitHub, download the latest refract-VERSION.zip from https://github.com/z3roll/refract/releases/latest, overwrite files with the same name in the existing folder, don't delete anything else, then have me click the reload arrow on the Refract card in chrome://extensions. Never ask me to remove the extension first, because that deletes my library.
2. On macOS, ask which model I want to use. If it's my existing Claude, ChatGPT or Antigravity plan, download https://github.com/z3roll/refract/releases/latest/download/install.sh, read it, tell me in a sentence or two what it does, and run it once I agree. Don't use sudo. Skip this step if I use an API key.
3. Remind me to choose a model on the settings page that opens. I'll sign in and enter any API key myself. Don't ask me to send you passwords or keys.
4. Have me open https://arxiv.org/pdf/2403.03507 and click the Refract icon to confirm it translates.
```

</details>

<details>
<summary><b>Using Claude, ChatGPT or Gemini on your Mac needs a small connector (skip this if you use an API key)</b></summary>

<br>

Extensions can't run local programs, so a small connector is needed. Automatic backup uses it too. Install it once per computer.

Open Terminal, paste this line and press Return:

```bash
 curl -fsSL https://github.com/z3roll/refract/releases/latest/download/install.sh | bash
```

It works from any folder, needs no admin password and has nothing to install first. The settings page notices it by itself, then walks you through installing and signing in to the official program. You sign in on the official page; Refract never reads or stores your credentials.

It writes only to your own user folder and runs only while Chrome is using it. You can read [the install script](native-host/install.sh) first.

To uninstall:

```bash
 curl -fsSL https://github.com/z3roll/refract/releases/latest/download/install.sh | bash -s -- --uninstall
```

</details>

<details>
<summary><b>Updating</b></summary>

<br>

**Installed from the store:** Chrome updates it for you. New versions go through store review first, so they arrive a little later than on GitHub.

**Installed from GitHub:** replace the files in the same folder, click the reload arrow on the Refract card in `chrome://extensions`, then refresh any open papers. Your library and settings stay. Don't remove the extension first: removing it deletes the local library.

**Moving from the GitHub copy to the store version:** Chrome treats them as two extensions, each with its own library, so move your papers first:

1. In the old copy, go to Settings → "Library and backup" → "Export, import or clear" and click "Export all papers".
2. Install the store version, go to the same place in it, click "Import from file" and choose that zip.
3. Pick your model again in the store version. Settings and API keys aren't part of the export.
4. Check that your papers and notes are there, then remove the old copy.

</details>

## Using it

| To | Do this |
| --- | --- |
| Translate a paper | Open its PDF or full-text HTML and click the icon. The translation opens in a new tab |
| Translate the whole paper at once | Switch the toolbar from “On demand” to “Full” |
| Switch between original and translation | Click the icon again on the translated page, or use the toolbar switch |
| Check a citation | Hover for a summary, click for an introduction and the reason it's cited |
| Save a citation | Click "Add to library" and choose a folder. It's translated only when you open it and click "Translation" |
| Look up an author | Click the name |
| Take notes | Select a passage and click Notes in the toolbar. It's quoted with its page number |
| Change models | Click the model name in the toolbar |
| Find a paper you've read | Search the library by title, label or concept. `SIGIR 2023` and `SIGIR'23` both work |
| Cite a paper | Choose Copy BibTeX in the paper's ⋯ menu. In the knowledge base you can select several at once |
| Bring in your Zotero library | Settings → Library and backup → Import from Zotero. Folders and paper details come along |
| Open the knowledge base | Click the icon on an abstract page or any page that isn't a paper |

A [detailed guide](docs/guide.md) is available in Chinese.

## Privacy

- **No server, no tracking.** Paper text goes only to the model you choose.
- **Your library lives on your computer.** Automatic backup writes only to the folder you pick.
- **Keys stay local.** They're stored in plain text in Chrome's extension storage, which web pages can't read, and are never included in backups or exports.
- **It works on a page only after you click.** To look up authors, citations and venues, titles, identifiers or author names are sent to OpenAlex, Semantic Scholar, Crossref, arXiv, Wikidata and ORCID.
- **It doesn't follow instructions hidden in papers.** The model can only return text. It can't read files, run commands or browse.

See [PRIVACY.md](PRIVACY.md) for the full policy.

## License and thanks

The code is open source under the [MIT license](LICENSE). Third-party content keeps its own licenses, listed in [THIRD_PARTY.md](THIRD_PARTY.md).

PDF parsing by [PDF.js](https://mozilla.github.io/pdf.js/). Venue ranks compiled from the [CCF list](https://www.ccf.org.cn/), [CCFrank4dblp](https://github.com/WenyanLiu/CCFrank4dblp), [ICORE](https://portal.core.edu.au/conf-ranks/) and [ccfddl](https://ccfddl.com/). Paper data from [OpenAlex](https://openalex.org/), [Semantic Scholar](https://www.semanticscholar.org/), [Crossref](https://www.crossref.org/) and [arXiv](https://arxiv.org/).

<sub>The paper in the screenshots is <a href="https://arxiv.org/abs/2403.03507">GaLore</a> (Zhao et al., CC BY 4.0), translated by Claude. Library, usage and sign-in states are examples. Claude, ChatGPT and Gemini are trademarks of their owners; Refract isn't affiliated with them.</sub>
