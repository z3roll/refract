// PDF 版面分析：把零散的文字块还原成段落，区分正文、标题、图注、公式、表格、参考文献，
// 并把句子里的公式换成占位符。坐标统一用 72dpi 的页面坐标，y 轴向下，y 指文字基线。
(() => {
  const PT = (globalThis.PT ||= {});

  // ---------- 从 pdf.js 取出文字和图形 ----------

  const mul = (m, n) => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
  function boxOf(m, x0, y0, x1, y1) {
    const xs = [];
    const ys = [];
    for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) {
      xs.push(m[0] * x + m[2] * y + m[4]);
      ys.push(m[1] * x + m[3] * y + m[5]);
    }
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  }
  const intersect = (a, b) => ({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });

  function readGraphics(ops, OPS, viewport) {
    const pageBox = { x0: 0, y0: 0, x1: viewport.width, y1: viewport.height };
    let ctm = viewport.transform;
    let clip = pageBox;
    let pendingClip = false;
    const stack = [];
    const shapes = [];
    const hidden = []; // 被裁剪掉、页面上看不见的文字的起点。插图从幻灯片里裁出来时，框外的字还留在文件里
    let text = [1, 0, 0, 1, 0, 0];
    let at = [0, 0];
    let leading = 0;
    const move = (x, y) => (at = [at[0] + x, at[1] + y]);
    const add = (b) => {
      const r = intersect(b, clip);
      if (r.x1 >= r.x0 && r.y1 >= r.y0) shapes.push(r);
    };
    const images = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintSolidColorImageMask, OPS.shadingFill].filter((x) => x !== undefined));
    ops.fnArray.forEach((fn, i) => {
      const args = ops.argsArray[i];
      if (fn === OPS.save) stack.push([ctm, clip]);
      else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) [ctm, clip] = stack.pop() || [ctm, clip];
      else if (fn === OPS.transform) ctm = mul(ctm, args);
      else if (fn === OPS.paintFormXObjectBegin) {
        stack.push([ctm, clip]);
        if (args?.[0]) ctm = mul(ctm, args[0]);
        if (args?.[1]) clip = intersect(clip, boxOf(ctm, ...args[1]));
      } else if (fn === OPS.clip || fn === OPS.eoClip) pendingClip = true;
      else if (fn === OPS.constructPath) {
        const mm = args[2];
        if (!mm || !Number.isFinite(mm[0])) return;
        const b = boxOf(ctm, mm[0], mm[1], mm[2], mm[3]);
        if (pendingClip) {
          clip = intersect(clip, b);
          pendingClip = false;
        }
        if (args[0] !== OPS.endPath) add(b);
      } else if (fn === OPS.beginText) [text, at] = [[1, 0, 0, 1, 0, 0], [0, 0]];
      else if (fn === OPS.setTextMatrix) [text, at] = [args.length === 1 ? args[0] : args, [0, 0]];
      else if (fn === OPS.moveText) move(args[0], args[1]);
      else if (fn === OPS.setLeadingMoveText) move(args[0], args[1]), (leading = args[1]);
      else if (fn === OPS.setLeading) leading = args[0];
      else if (fn === OPS.nextLine) move(0, leading);
      else if (fn === OPS.showText) {
        const [, , , , x, y] = mul(mul(ctm, text), [1, 0, 0, 1, ...at]);
        if (x < clip.x0 - 3 || x > clip.x1 + 3 || y < clip.y0 - 3 || y > clip.y1 + 12) hidden.push([x, y]);
      } else if (images.has(fn)) add(fn === OPS.shadingFill ? clip : boxOf(ctm, 0, 0, 1, 1));
    });
    return { shapes, hidden };
  }

  PT.extractPage = async (page, OPS) => {
    const viewport = page.getViewport({ scale: 1 });
    // 先取绘图指令，字体信息会随之加载好。
    const ops = await page.getOperatorList();
    const content = await page.getTextContent();
    const fonts = {};
    const fontName = (id) => {
      if (!(id in fonts)) {
        try {
          fonts[id] = (page.commonObjs.get(id)?.name || '').replace(/^[A-Z]{6}\+/, '');
        } catch {
          fonts[id] = '';
        }
      }
      return fonts[id];
    };
    const { shapes, hidden } = readGraphics(ops, OPS, viewport);
    const items = [];
    let aside = ''; // arXiv 印在侧边的编号
    for (const it of content.items) {
      if (!it.str || !it.str.trim()) continue;
      const m = mul(viewport.transform, it.transform);
      if (Math.abs(Math.atan2(m[1], m[0])) > 0.03) { // 竖排、斜排的文字（arXiv 侧边栏、坐标轴标题）不动
        aside += it.str;
        continue;
      }
      if (hidden.some(([x, y]) => Math.abs(x - m[4]) < 0.6 && Math.abs(y - m[5]) < 0.6)) continue;
      // 字号看纵向。有的图里字体自己带着很怪的缩放，纵向写着 80、横向 6，真正显示的是横向那个（字宽也是按它算的）
      const [across, up] = [Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])];
      items.push({
        str: it.str, x: m[4], y: m[5], w: it.width, size: up > 2.5 * across || up < across / 2.5 ? across : up,
        font: fontName(it.fontName), mono: content.styles[it.fontName]?.fontFamily === 'monospace',
      });
    }
    return { index: page.pageNumber - 1, width: viewport.width, height: viewport.height, aside, items, shapes };
  };

  // ---------- 字体判断 ----------

  const MATH_FONT = /^(CMMI|CMSY|CMEX|CMBSY|CMMIB|CMBMI|MSAM|MSBM|EUFM|EUFB|EUSM|EURM|RSFS|LASY|STMARY|WASY|MTMI|MTSY|MTEX|MTGU|TXSY|TXEX|TXMI|PXSY|PXMI|RTXMI|RPXMI|NTXMI|NTXSY|NTXEX|ESINT|BBM|DSROM|BBOLD|FOURIER|LMMATH)|Math|^Symbol|NewTX.*MI|LibertineMI/i;
  const BOLD_FONT = /bold|black|heavy|demi|-Medi(?!um)|CMBX|SFBX|CMSSBX|\bB$|Lin(?:Libertine|Biolinum)\w*T[BZ]/i; // 最后一种是 ACM 模板的字体
  const isBold = (f) => BOLD_FONT.test(f);
  const isItalic = (f) => /ital|obli|CMTI|SFTI|Lin(?:Libertine|Biolinum)\w*T\w?I/i.test(f);
  // 单个出现时可以直接当文字处理的符号，不必截图
  const PLAIN_SYMBOL = /^[\s\d→←↔⇒≈≤≥<>=×÷±∼~•·…%‰°§†‡′/,.;:|+\-−∗*⋆µμ]+$/;
  const GLUE = /^[\s\d.,()[\]{}|=+\-−–*/<>:;!'′]*$/;

  const mode = (map) => [...map].sort((a, b) => b[1] - a[1])[0]?.[0];
  const bump = (map, k, n) => map.set(k, (map.get(k) || 0) + n);
  const round = (x, s) => Math.round(x / s) * s;
  const words = (s) => (s.match(/\p{L}{2,}/gu) || []).length;

  // ---------- 行 ----------

  function finishLine(items) {
    items.sort((a, b) => a.x - b.x);
    const sizes = new Map();
    items.forEach((it) => bump(sizes, round(it.size, 0.1), it.str.length));
    const size = mode(sizes);
    const main = items.filter((it) => Math.abs(it.size - size) < 0.15);
    const ys = new Map();
    main.forEach((it) => bump(ys, round(it.y, 0.1), it.str.length));
    const total = items.reduce((n, it) => n + it.str.length, 0);
    const share = (f) => items.reduce((n, it) => n + (f(it) ? it.str.length : 0), 0) / total;
    const fonts = new Map();
    main.forEach((it) => bump(fonts, it.font, it.str.length));
    // 粗体只看文字本身，标题里夹着的公式不算
    const prose = main.filter((it) => !MATH_FONT.test(it.font) && /\p{L}{2}/u.test(it.str));
    const letters = prose.reduce((n, it) => n + it.str.length, 0);
    return {
      items, size, y: mode(ys), x0: items[0].x, x1: Math.max(...items.map((it) => it.x + it.w)), font: mode(fonts),
      bold: letters ? prose.reduce((n, it) => n + (isBold(it.font) ? it.str.length : 0), 0) / letters : share((it) => isBold(it.font)), mono: share((it) => it.mono), chars: total,
      str: items.map((it, i) => (i && it.x - items[i - 1].x - items[i - 1].w > it.size * 0.12 ? ' ' : '') + it.str).join('').trim(),
    };
  }

  // 根号、大括号、求和号的基线在字形顶部，不能用来判断是不是同一行
  const isLoose = (it) => /^(CMEX|MTEX|TXEX|NTXEX)/i.test(it.font) || /^[√∑∏∫]/.test(it.str);

  const isAccent = (it) => /^\s*[˜¯ˆ˙¨´`˘ˇ~^\u0300-\u036f\u20d7]\s*$/.test(it.str);

  // 段首占两三行高的大号首字母（IEEE 等模板）。并进它后面的第一个词，否则会把旁边几行搅成一行
  function dropCaps(page) {
    const items = [...page.items];
    const caps = [];
    for (let i = 0; i < items.length - 1; i++) {
      const cap = items[i];
      const next = items[i + 1];
      const gap = next.x - cap.x - cap.w;
      if (!/^\s*["“‘']?\p{Lu}\s*$/u.test(cap.str) || cap.size < 1.8 * next.size || !/^\s*\p{L}/u.test(next.str)) continue;
      if (gap < -1 || gap > 0.8 * next.size || Math.abs(cap.y - 0.66 * cap.size - next.y + 0.66 * next.size) > 0.7 * next.size || cap.y < next.y + 0.6 * next.size) continue;
      const rest = next.str.trimStart();
      const word = rest.match(/^\p{L}+/u)[0];
      // “A new …” 里的 A 自己就是一个词
      const alone = /[AI]$/.test(cap.str.trim()) && /^\p{Ll}/u.test(word) && items.some((it) => new RegExp(`(^|\\s)${word}(\\s|$)`).test(it.str) && it !== next);
      const tail = /^\p{Lu}\p{Ll}/u.test(word) ? rest[0].toLowerCase() + rest.slice(1) : rest;
      items.splice(i, 2, { ...next, str: cap.str.trim() + (alone ? ' ' : '') + tail, x: cap.x, w: next.x + next.w - cap.x });
      caps.push({ cap, x: next.x, y: next.y, size: next.size, line: items[i] });
    }
    return { items, caps };
  }

  function buildLines(page) {
    const raw = [];
    let cur = null;
    const { items, caps } = dropCaps(page);
    for (const it of items) {
      const last = cur?.at(-1);
      const loose = isLoose(it);
      if (last) {
        const big = Math.max(it.size, cur.size);
        const gap = it.x - cur.x1;
        const sameRow = loose || cur.loose
          ? Math.abs(it.y - cur.y) < 1.6 * big && gap < 0.6 * big
          : Math.abs(it.y - cur.y) < 0.55 * big && (isLoose(last) || Math.abs(it.y - last.y) < 0.9 * big);
        // 分数的分母会退回到分子左边重新开始；波浪号、横线等重音符号画在字母之前
        const small = it.size < 0.82 * cur.size && last.size < 0.82 * cur.size;
        const back = small ? 9 * big : isAccent(last) ? 0.6 * big : 1;
        const ahead = gap > -(small ? 9 : isAccent(last) ? 1.3 : 0.6) * big;
        if (sameRow && ahead && it.x >= last.x - back && gap < 1.5 * big) {
          cur.push(it);
          cur.x1 = Math.max(cur.x1, it.x + it.w);
          if (!loose && (cur.loose || it.size > cur.size + 0.5)) Object.assign(cur, { size: it.size, y: it.y, loose: false });
          continue;
        }
      }
      cur = Object.assign([it], { x1: it.x + it.w, y: it.y, size: it.size, loose });
      raw.push(cur);
    }
    const lines = raw.map(finishLine);
    // 同一行里被拆开的片段（多见于上下标先后顺序不同）再拼回去
    for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
        const [a, b] = lines[i].x0 <= lines[j].x0 ? [lines[i], lines[j]] : [lines[j], lines[i]];
        const big = Math.max(a.size, b.size);
        const near = b.x0 - a.x1;
        if (Math.abs(a.y - b.y) < 0.45 * big && near < 0.8 * big && near > -0.3 * big) {
          lines[i] = finishLine([...a.items, ...b.items]);
          lines.splice(j, 1);
          j = i;
        }
      }
    }
    for (const c of caps) {
      for (const l of lines) {
        if (l.items.includes(c.line)) l.cap = { x0: c.cap.x, x1: c.cap.x + c.cap.w, y: c.cap.y, size: c.cap.size, up: 0.78 * c.cap.size, down: 0.06 * c.cap.size };
        // 首字母右边的几行往里缩了，译文不用让开它
        else if (Math.abs(l.x0 - c.x) < 2 && l.y > c.y && l.y < c.cap.y + 0.4 * c.size) l.x0 = c.cap.x;
      }
    }
    return lines;
  }

  // ---------- 图形区域和表格 ----------

  const CELL = 4;
  function graphicRegions(page) {
    const cols = Math.ceil(page.width / CELL);
    const rows = Math.ceil(page.height / CELL);
    const grid = new Int32Array(cols * rows); // 0 空白，-1 有图形，>0 连通块编号
    const rules = [];
    const drawn = [];
    for (const s of page.shapes) {
      const w = s.x1 - s.x0;
      const h = s.y1 - s.y0;
      if (w * h > page.width * page.height * 0.7) continue; // 整页底色
      if (h < 2 && w > 30) {
        rules.push(s);
        continue;
      }
      const cx0 = Math.max(0, Math.floor(s.x0 / CELL) - 1);
      const cx1 = Math.min(cols - 1, Math.floor(s.x1 / CELL) + 1);
      const cy0 = Math.max(0, Math.floor(s.y0 / CELL) - 1);
      const cy1 = Math.min(rows - 1, Math.floor(s.y1 / CELL) + 1);
      if (cx0 > cx1 || cy0 > cy1) continue;
      drawn.push({ box: s, cell: cy0 * cols + cx0 });
      for (let y = cy0; y <= cy1; y++) grid.fill(-1, y * cols + cx0, y * cols + cx1 + 1);
    }
    let label = 0;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] !== -1) continue;
      grid[i] = ++label;
      const queue = [i];
      while (queue.length) {
        const c = queue.pop();
        const x = c % cols;
        for (const [n, ok] of [[c - 1, x > 0], [c + 1, x < cols - 1], [c - cols, c >= cols], [c + cols, c < cols * (rows - 1)]]) {
          if (ok && grid[n] === -1) {
            grid[n] = label;
            queue.push(n);
          }
        }
      }
    }
    // 连通块只用来分组，区域边界取图形的真实范围，免得把紧贴着的图注圈进来
    const byLabel = new Map();
    for (const { box, cell } of drawn) {
      const r = byLabel.get(grid[cell]);
      if (!r) byLabel.set(grid[cell], { ...box });
      else Object.assign(r, { x0: Math.min(r.x0, box.x0), y0: Math.min(r.y0, box.y0), x1: Math.max(r.x1, box.x1), y1: Math.max(r.y1, box.y1) });
    }
    const regions = [...byLabel.values()].filter((r) => r.x1 - r.x0 > 30 && r.y1 - r.y0 > 20);
    // 坐标轴、图框的横线属于图，不当成表格线
    const touches = (u, r) => u.x0 > r.x0 - 4 && u.x1 < r.x1 + 4 && u.y0 > r.y0 - 4 && u.y1 < r.y1 + 4;
    return { regions, rules: rules.filter((u) => !regions.some((r) => touches(u, r))) };
  }

  function tableRegions(rules, lines, page) {
    const groups = [];
    for (const r of [...rules].sort((a, b) => a.y0 - b.y0)) {
      const g = groups.find((t) => Math.abs(t.x0 - r.x0) < 5 && Math.abs(t.x1 - r.x1) < 5);
      if (g) g.ys.push(r.y0);
      else groups.push({ x0: r.x0, x1: r.x1, ys: [r.y0] });
    }
    const out = [];
    for (const g of groups) {
      if (g.ys.length < 2) continue;
      const t = { x0: g.x0 - 4, x1: g.x1 + 4, y0: g.ys[0] - 2, y1: g.ys.at(-1) + 3 };
      if (t.y1 - t.y0 > page.height * 0.75 || t.y1 - t.y0 < 10) continue;
      const inside = lines.filter((l) => l.y > t.y0 && l.y - l.size * 0.5 < t.y1 && l.x0 > t.x0 - 2 && l.x1 < t.x1 + 2);
      const byRow = new Map();
      inside.forEach((l) => bump(byRow, round(l.y, 3), 1));
      const gappy = (l) => l.items.some((it, i) => i && it.x - l.items[i - 1].x - l.items[i - 1].w > 0.8 * l.size);
      const multi = [...byRow.values()].filter((n) => n > 1).length + inside.filter(gappy).length;
      if (byRow.size && multi / byRow.size >= 0.4) out.push(t);
    }
    return out;
  }

  const within = (l, r, pad = 0) => {
    const cx = (l.x0 + l.x1) / 2;
    const cy = l.y - l.size * 0.3;
    return cx > r.x0 - pad && cx < r.x1 + pad && cy > r.y0 - pad && cy < r.y1 + pad;
  };

  // ---------- 段落 ----------

  const BULLET = /^[•◦▪■●○–‣∙⋄►▶➢✓*]\s*(?=\S)/;
  const NUMBERED = /^(\(?(\d{1,2}|[a-z]|[ivx]{1,4})[.)]|\[\d{1,3}\])\s+(?=\S)/;
  const ENDS_SENTENCE = /[.!?:;。][)\]”"'’]*\s*(\[[\d,\s–-]+\])?$/;
  const center = (l) => (l.x0 + l.x1) / 2;

  // 列表项的第一行：下一行往里缩，和文字对齐。有编号的（段落里正好以 (1) 开头的行，下一行不会缩），
  // 或者上一行话已说完、这一行没说完就缩进去的（“State 1: …”这类）；新段落的首行缩进不会接在没说完的行后面
  const startsItem = (prev, line, next, lead) => Boolean(next) && !NUMBERED.test(next.str) && next.zone === line.zone
    && (NUMBERED.test(line.str) || (ENDS_SENTENCE.test(prev.str) && !ENDS_SENTENCE.test(line.str) && /^\p{Lu}/u.test(line.str)))
    && Math.abs(next.size - line.size) < 0.08 * line.size + 0.1 && next.y - line.y > 0.4 * line.size && next.y - line.y < 1.4 * lead * line.size
    && next.x0 - line.x0 > 0.6 * line.size && next.x0 - line.x0 < 4 * line.size;

  function joins(block, line, lead, next) {
    const ls = block.lines;
    const prev = ls.at(-1);
    const em = prev.size;
    const dy = line.y - prev.y;
    if (dy < 0.4 * em) return false;
    if (dy > 1.32 * lead * em) {
      // 句子里有根号、分数时行距会被撑开：上一行写满且没有结束，就仍算同一段
      const tall = [prev, line].some((l) => l.items.some((i) => Math.abs(i.y - l.y) > 0.08 * em));
      const full = prev.x1 > Math.max(...ls.map((l) => l.x1), line.x1) - 2 * em;
      if (!tall || !full || dy > 2 * lead * em || ENDS_SENTENCE.test(prev.str) || prev.bold > 0.9) return false;
    }
    if (Math.abs(line.size - prev.size) > 0.08 * em + 0.1) return false;
    if (Math.min(prev.x1, line.x1) - Math.max(prev.x0, line.x0) < 0.4 * Math.min(prev.x1 - prev.x0, line.x1 - line.x0)) return false;
    // 段首的粗体小标题可能在行尾断开，下一行接着它的后半截
    const runIn = isBold(line.items[0].font) && /^\p{Ll}/u.test(line.str);
    if ((prev.bold > 0.95 && line.bold < 0.3 && !runIn) || (line.bold > 0.95 && prev.bold < 0.3)) return false;
    if (prev.mono > 0.8 !== line.mono > 0.8) return false;
    if (BULLET.test(line.str) || startsItem(prev, line, next, lead)) return false;
    if (line.bold > 0.9 && /^(\d+\.)*\d+\.?\s+\p{Lu}/u.test(line.str)) return false; // 紧挨着的下一级标题
    const marked = BULLET.test(ls[0].str) || NUMBERED.test(ls[0].str);
    const centered = Math.abs(center(line) - center(prev)) < 2.5;
    const left = ls.length > 1 ? Math.min(...ls.slice(1).map((l) => l.x0)) : ls[0].x0;
    const right = Math.max(...ls.map((l) => l.x1));
    const delta = line.x0 - left;
    // 上一行提前结束又是句尾，说明那一段已经写完
    const closed = ENDS_SENTENCE.test(prev.str) && !/[:;]$/.test(prev.str) && Math.max(right, line.x1) - prev.x1 > 3 * em && /^[\p{Lu}\d“"(]/u.test(line.str);
    if (Math.abs(delta) <= 0.5 * em) return centered || !closed;
    if (centered) return true;
    if (ls.length === 1) {
      // “1) High Sorting Cost. Nodes need …”：编号跟着段首缩进，写满一行后回到栏边
      const wraps = !ENDS_SENTENCE.test(prev.str) && /^\p{Ll}/u.test(line.str) && delta > -2.5 * em && prev.x1 > line.x1 - 2 * em;
      if (delta < 0) return delta > -4.5 * em && (!marked || wraps);
      // 悬挂缩进：有编号、项目符号的，或者上一行话没说完、这一行接着以小写开头的（“Default: …”这类说明列表）
      const midway = !ENDS_SENTENCE.test(prev.str) && /^\p{Ll}/u.test(line.str) && prev.chars > 20;
      return (marked || midway) && delta < 4 * em;
    }
    return false;
  }

  function buildBlocks(page, lines, lead) {
    const blocks = [];
    for (const [i, line] of lines.entries()) {
      const last = blocks.at(-1);
      if (last && last.zone === line.zone && joins(last, line, lead, lines[i + 1])) last.lines.push(line);
      else blocks.push({ page: page.index, zone: line.zone, lines: [line] });
    }
    for (const b of blocks) {
      const ls = b.lines;
      b.size = mode(ls.reduce((m, l) => (bump(m, l.size, l.chars), m), new Map()));
      b.x0 = Math.min(...ls.map((l) => l.x0));
      b.x1 = Math.max(...ls.map((l) => l.x1));
      b.top = ls[0].y - 0.78 * b.size;
      b.bottom = ls.at(-1).y + 0.24 * b.size;
      b.chars = ls.reduce((n, l) => n + l.chars, 0);
      b.str = ls.map((l) => l.str).join(' ');
      b.words = words(b.str);
      b.bold = ls.reduce((n, l) => n + l.bold * l.chars, 0) / b.chars;
      b.mono = ls.reduce((n, l) => n + l.mono * l.chars, 0) / b.chars;
      // 小型大写的标题（ICLR、IEEE 等模板）：首字母是正常字号，其余是缩小的大写字母，按首字母的字号算
      const tallest = Math.max(...ls.flatMap((l) => l.items.map((it) => it.size)));
      if (ls.length <= 2 && tallest > b.size * 1.15 && tallest < b.size * 1.4 && /\p{Lu}{4}/u.test(b.str) && !/\p{Ll}/u.test(b.str)) Object.assign(b, { size: tallest, caps: true });
    }
    return blocks;
  }

  // ---------- 句内公式 ----------

  // 把一行拆成 文字 / 公式 两种片段
  function lineRuns(line, isMath) {
    const runs = [];
    line.items.forEach((it, i) => {
      const prev = line.items[i - 1];
      const script = it.size < 0.82 * line.size && Math.abs(it.y - line.y) > 0.08 * line.size;
      const math = script || (isMath(it.font) && !(PLAIN_SYMBOL.test(it.str) && Math.abs(it.y - line.y) < 0.5));
      runs.push({ math, items: [it], space: Boolean(prev && it.x - prev.x - prev.w > 0.12 * line.size) || /^\s/.test(it.str) || /\s$/.test(prev?.str || '') });
    });
    // 紧贴着公式的单个符号（例如 μ 后面跟着下标）属于公式
    for (let i = 0; i < runs.length; i++) {
      const it = runs[i].items[0];
      const touches = (r) => r?.math && Math.min(Math.abs(it.x - r.items[0].x - r.items[0].w), Math.abs(r.items[0].x - it.x - it.w)) < 0.12 * line.size;
      if (!runs[i].math && isMath(it.font) && /[^\s.,;:]/.test(it.str) && (touches(runs[i - 1]) || touches(runs[i + 1]))) runs[i].math = true;
    }
    // 重音符号和它盖住的字母是一体的
    for (let i = 0; i < runs.length; i++) {
      const it = runs[i].items[0];
      const over = (r) => r && r.items[0].x < it.x + it.w && it.x < r.items[0].x + r.items[0].w;
      if (!isAccent(it)) continue;
      for (const r of [runs[i - 1], runs[i + 1]]) if (over(r) && r.items[0].str.trim().length === 1 && (r.math || isMath(r.items[0].font))) runs[i].math = r.math = true;
    }
    // 紧贴着上下标的小号字也是公式的一部分，例如斜分数的分母
    for (let i = 1; i < runs.length; i++) {
      const it = runs[i].items[0];
      if (runs[i].math || it.size > 0.82 * line.size) continue;
      const near = (r) => r && Math.min(Math.abs(it.x - r.items[0].x - r.items[0].w), Math.abs(r.items[0].x - it.x - it.w)) < 0.2 * line.size;
      const glued = (k) => near(runs[k]) && (runs[k].math || (GLUE.test(runs[k].items[0].str) && runs[k + Math.sign(k - i)]?.math));
      if (glued(i - 1) || glued(i + 1)) runs[i].math = true;
    }
    // 夹在公式中间的数字、括号、等号并进公式
    for (let i = 1; i < runs.length; i++) {
      if (runs[i].math || !runs[i - 1].math) continue;
      let j = i;
      let length = 0;
      while (j < runs.length && !runs[j].math && GLUE.test(runs[j].items[0].str)) length += runs[j++].items[0].str.length;
      if (j < runs.length && runs[j].math && length <= 24) for (let k = i; k < j; k++) runs[k].math = true;
    }
    const out = [];
    for (const r of runs) {
      const last = out.at(-1);
      if (last?.math && r.math && r.items[0].x - last.items.at(-1).x - last.items.at(-1).w < 1.2 * line.size) last.items.push(...r.items);
      else out.push(r);
    }
    return out;
  }

  // 盖住一行原文需要的范围；遇到伸出这一行的横线（表格线、分隔线）就停住，不要擦掉它
  function coverOf(l, shapes) {
    let up = Math.max(0.84 * l.size, ...l.items.map((i) => l.y - i.y + (isLoose(i) ? 0.1 : 0.78) * i.size));
    let down = Math.max(0.32 * l.size, ...l.items.map((i) => i.y - l.y + 0.28 * i.size));
    for (const u of shapes) {
      if (u.y1 - u.y0 > 1.6 || u.x1 < l.x0 || u.x0 > l.x1 || (u.x0 > l.x0 - 3 && u.x1 < l.x1 + 3)) continue;
      if (u.y0 > l.y + 0.1 * l.size) down = Math.min(down, Math.max(0, u.y0 - l.y - 0.3));
      else if (u.y1 < l.y - 0.6 * l.size) up = Math.min(up, l.y - u.y1 - 0.3);
    }
    return { x0: l.x0, x1: l.x1, y: l.y, size: l.size, up, down };
  }

  function mathBox(run, line, shapes) {
    const x0 = Math.min(...run.items.map((i) => i.x));
    const x1 = Math.max(...run.items.map((i) => i.x + i.w));
    const up = Math.max(...run.items.map((i) => line.y - i.y + (isLoose(i) ? 0.08 : 0.8) * i.size), 0.72 * line.size);
    const down = Math.max(...run.items.map((i) => i.y - line.y + (isLoose(i) ? 0 : 0.24) * i.size), 0.2 * line.size);
    const box = { x0: x0 - 0.4, x1: x1 + 0.6, up: Math.min(up, 1.5 * line.size), down: Math.min(down, 1.1 * line.size) };
    // 截图只取公式自己的字形和横线，免得把上下相邻行的笔画也带进来
    box.clips = run.items.map((i) => {
      const root = /^√/.test(i.str);
      const [a, d] = isLoose(i) ? [0.12, root ? 1.05 : 3] : [0.8, 0.26];
      return { x0: i.x - 0.6, x1: i.x + i.w + 0.8, y0: i.y - a * i.size, y1: i.y + d * i.size };
    });
    for (const u of shapes) {
      if (u.y1 - u.y0 < 1.6 && u.x0 > x0 - 2 && u.x1 < x1 + 2 && u.y0 > line.y - box.up - 1 && u.y1 < line.y + box.down + 1) {
        box.clips.push({ x0: u.x0 - 0.3, x1: u.x1 + 0.3, y0: u.y0 - 0.4, y1: u.y1 + 0.4 });
      }
    }
    return box;
  }

  // ---------- 主流程 ----------

  const REF_HEADING = /^((\d+|[A-Z]|[IVX]+)\.?\s+)?(references|bibliography|literature cited|works cited|参考文献)\s*$/i;
// “Fig. 3 shows …” 是正文，“Fig. 3: …”“Figure 3 Overview …” 才是图注
  const CAPTION = /^(Supplementary )?(Figure|FIGURE|Fig\.?|FIG\.?|Table|TABLE|Tab\.?|TAB\.?|Algorithm|Listing|Scheme|Exhibit)\s*([A-Z]?\.?\d+[a-z]?|[IVX]+(?![IVX]))\s*([.:|–—-]|\p{Lu})/u;

  /** pages 为 extractPage 的结果，url 用来认来源；返回 { segments, title, abstract, refs, arxiv, front: 正文从第几页开始, people: 封面上的作者 } */
  PT.analyze = (pages, url = '') => {
    const lines = pages.map(buildLines);
    const all = lines.flat();
    if (!all.length) return { segments: [], title: '', abstract: '', refs: [], arxiv: '', front: 0, people: [] };
    const source = PT.sourceOf(url, lines.slice(0, 2).flat().map((l) => l.str).join('\n'), pages.length);
    const { front } = source;

    // 全文统计：正文字号、正文字体、行距
    const sizes = new Map();
    all.forEach((l) => bump(sizes, round(l.size, 0.5), l.chars));
    const body = mode(sizes);
    const fonts = new Map();
    all.forEach((l) => Math.abs(l.size - body) < 0.4 && bump(fonts, l.font, l.chars));
    const bodyFont = mode(fonts) || '';
    const computerModern = /^(CM|SF|LM|NomencCM)/i.test(bodyFont);
    const isMath = (f) => MATH_FONT.test(f) || (!computerModern && /^(CMR|CMBX|LMRoman|MTR)\d*/i.test(f));
    const leads = new Map();
    for (const ls of lines) {
      ls.forEach((l, i) => {
        const p = ls[i - 1];
        if (p && Math.abs(l.size - body) < 0.4 && Math.abs(p.size - l.size) < 0.2 && l.y > p.y && l.y - p.y < 3 * l.size) bump(leads, round((l.y - p.y) / l.size, 0.05), 1);
      });
    }
    const lead = Math.min(2.4, Math.max(1.1, mode(leads) || 1.2));

    // 页眉页脚：靠近页边、在多页重复出现（忽略数字）
    const margins = new Map();
    const marginKey = (l) => l.str.replace(/\d+/g, '#').toLowerCase();
    pages.forEach((p, i) => lines[i].forEach((l) => (l.y < p.height * 0.085 || l.y > p.height * 0.92) && bump(margins, marginKey(l), 1)));
    const isMargin = (l, p) => (l.y < p.height * 0.085 || l.y > p.height * 0.92) && (/^[\d\sivx–-]*$/i.test(l.str) || margins.get(marginKey(l)) >= Math.max(2, pages.length * 0.25));

    const vocab = new Map();
    for (const l of all) {
      // 行尾断开的半个词不算数
      for (const w of l.str.replace(/[A-Za-z]+-$/, '').toLowerCase().match(/[a-z]+(?:-[a-z]+)*/g) || []) {
        bump(vocab, w, 1);
        if (w.includes('-')) w.split('-').forEach((part) => bump(vocab, part, 1));
      }
    }

    const blocks = pages.flatMap((page, i) => {
      const { regions, rules } = graphicRegions(page);
      const tables = tableRegions(rules, lines[i], page);
      for (const l of lines[i]) {
        const t = tables.findIndex((r) => within(l, r));
        const g = regions.findIndex((r) => within(l, r));
        l.zone = t >= 0 ? `table${t}` : g >= 0 ? `figure${g}` : '';
        if (t >= 0) l.region = tables[t];
      }
      return buildBlocks(page, lines[i].filter((l) => !isMargin(l, page)), lead);
    });

    // 每页的栏：取多行正文段落的左右边界
    const columns = pages.map((p) => {
      const cols = [];
      for (const b of blocks.filter((x) => x.page === p.index && !x.zone && x.lines.length >= 3 && x.words > 15 && Math.abs(x.size - body) < 1.2)) {
        const c = cols.find((k) => Math.min(k.x1, b.x1) - Math.max(k.x0, b.x0) > 0.7 * Math.min(k.x1 - k.x0, b.x1 - b.x0));
        if (c) Object.assign(c, { x0: Math.min(c.x0, b.x0), x1: Math.max(c.x1, b.x1) });
        else cols.push({ x0: b.x0, x1: b.x1 });
      }
      return cols;
    });
    const columnOf = (b) => columns[b.page].find((c) => b.x0 >= c.x0 - 3 && b.x1 <= c.x1 + 3);

    classify();
    link();
    return toSegments();

    function classify() {
      // 首页：标题到摘要之间是作者和单位，保留原文
      const first = blocks.filter((b) => b.page === front && !b.zone);
      const titleBlock = first.filter((b) => b.top < pages[front].height * 0.5 && b.words >= 2).sort((a, b) => b.size - a.size || a.top - b.top)[0];
      const isTitle = titleBlock && titleBlock.size > body * 1.15;
      const abs = first.find((b) => /^abstract\b/i.test(b.str)) || first.find((b) => b.lines.length >= 4 && b.words > 40);
      let inRefs = false;
      let ended = false;
      for (const b of blocks) {
        // 封面、版权声明、页脚这些，按来源的规则保留原文
        if (b.page < front || (!b.zone && source.drop(b.str, b.page === front && b !== titleBlock && b.size < body - 0.4))) {
          b.type = 'skip';
          continue;
        }
        const mathShare = b.lines.reduce((n, l) => n + l.items.reduce((k, it) => k + (isMath(it.font) ? it.str.length : 0), 0), 0) / b.chars;
        const n = b.lines.length;
        const text = b.str.replace(BULLET, '').replace(NUMBERED, '');
        const col = columnOf(b);
        const numbered = /^(\d+(\.\d+)*|[A-Z](\.\d+)*|[IVX]+)\.?\s+\p{Lu}/u.test(b.str);
        // IEEE：一级标题是居中的小型大写，二级标题是斜体的 “A. …”，字号都和正文一样，也不加粗
        const middle = col && Math.abs((b.x0 + b.x1) / 2 - (col.x0 + col.x1) / 2) < 4 && b.x0 > col.x0 + 8;
        const plainHeading = (b.caps && (numbered || middle || REF_HEADING.test(b.str))) || (n <= 2 && /^[A-Z]\.\s+\p{Lu}/u.test(b.str) && b.lines.every((l) => isItalic(l.font)) && !ENDS_SENTENCE.test(b.str));
        const emphasized = b.bold > 0.9 || b.size > body * 1.08 || plainHeading;
        const huge = b.page !== front && b.size > 3 * body; // 除了封面，比正文大三倍以上的是图里的字，不是标题
        const heading = !b.zone && !huge && emphasized && n <= 3 && b.words >= 1 && /\p{L}{3}/u.test(b.str) && b.words <= 25 && b.mono < 0.5;
        if (heading && source.ends(b.str)) ended = true;
        if (ended) {
          b.type = 'skip';
          continue;
        }
        if (heading && REF_HEADING.test(b.str)) {
          inRefs = true;
          b.type = 'heading';
          continue;
        }
        if (inRefs && heading && (b.size > body * 1.08 || numbered || /^(appendix|supplement)/i.test(b.str)) && !/^\[/.test(b.str)) inRefs = false;

        b.ref = inRefs && !b.zone && !CAPTION.test(b.str); // 图表可能浮动到参考文献中间
        if (b.ref || (inRefs && b.zone)) b.type = 'skip';
        else if (isTitle && b === titleBlock) b.type = 'title';
        else if (b.page === front && isTitle && abs && b !== abs && b.top > titleBlock.top && b.bottom < abs.top + 2) b.type = 'skip';
        else if (b.zone.startsWith('table')) {
          const r = b.lines[0].region;
          b.type = n >= 3 && b.words > 25 && b.x1 - b.x0 > 0.7 * (r.x1 - r.x0) ? 'prose' : 'skip';
        } else if (CAPTION.test(b.str) && b.words >= 2 && mathShare < 0.6) b.type = 'caption';
        else if (b.mono > 0.6 || mathShare > 0.45 || b.lines.filter((l) => /^\d+:\s/.test(l.str)).length >= 2) b.type = 'skip'; // 代码、公式、伪代码
        else if (heading) b.type = 'heading';
        else if (b.words >= 8 && b.words / n >= 3 && b.size > 0.6 * body && b.size < 1.6 * body) b.type = 'prose';
        else if (b.zone) b.type = 'skip';
        else if (words(text) >= 1 && text !== b.str && Math.abs(b.size - body) < 0.8) b.type = 'prose'; // 短的列表项
        else if (/^\([a-z]\)\s/.test(b.str) && b.words >= 2 && b.size > 0.6 * body && mathShare < 0.25) b.type = 'prose'; // 子图标题
        else if (b.words >= 3 && Math.abs(b.size - body) < 1.6 && ENDS_SENTENCE.test(b.str) && mathShare < 0.25) b.type = 'prose';
        else if (b.words >= 2 && col && Math.abs(b.size - body) < 0.4 && b.x0 - col.x0 < 1.5 * body && mathShare < 0.2 && /\p{Ll}{3}/u.test(b.str)) b.type = 'prose';
        else b.type = 'skip';
      }
    }

    // 跨栏、跨页的段落连成一段再翻译，译完再按位置分回去
    function link() {
      const flow = blocks.filter((b) => b.type === 'prose' && Math.abs(b.size - body) < 0.4);
      flow.forEach((b, i) => {
        const next = flow[i + 1];
        if (!next) return;
        const last = b.lines.at(-1);
        // 中间可能隔着整页的图，所以允许跳过一两页
        const elsewhere = (next.page > b.page && next.page <= b.page + 3) || (next.page === b.page && next.x0 > b.x1 - 5);
        if (!elsewhere || ENDS_SENTENCE.test(last.str) || last.x1 < b.x1 - 2 * body) return;
        if (Math.abs(next.x1 - next.x0 - (b.x1 - b.x0)) > 0.35 * (b.x1 - b.x0) && next.lines.length > 1 && b.lines.length > 1) return;
        if (BULLET.test(next.str) || NUMBERED.test(next.str)) return;
        const left = next.lines.length > 1 ? Math.min(...next.lines.slice(1).map((l) => l.x0)) : next.x0;
        if (next.lines[0].x0 - left > 0.6 * body) return;
        b.next = next;
        next.linked = true;
      });
    }

    function joinHyphen(a, b) {
      const w1 = a.match(/([\p{L}\d]+(?:-[\p{L}\d]+)*)-$/u)?.[1];
      if (w1 && /^\d/.test(b)) return a + b;
      const w2 = b.match(/^\p{L}+/u)?.[0];
      if (!w1 || !w2) return null;
      const caps = /^\p{Lu}{2,}$/u.test(w1) && /^\p{Lu}{2,}$/u.test(w2) && vocab.has((w1 + w2).toLowerCase()); // 全大写标题里断开的词
      if (caps) return a.slice(0, -1) + b;
      if (/\d$|\p{Lu}$/u.test(w1) || /^\p{Lu}/u.test(w2) || /^\p{L}+-\p{L}/u.test(b)) return a + b;
      const l1 = w1.toLowerCase();
      const l2 = w2.toLowerCase();
      const whole = vocab.get(l1 + l2) || 0;
      const hyphened = vocab.get(`${l1}-${l2}`) || 0;
      const keep = hyphened > whole || l1.includes('-') || (!whole && !hyphened && vocab.has(l1) && vocab.has(l2) && l1.length > 3 && l2.length > 3);
      return (keep ? a : a.slice(0, -1)) + b;
    }

    // 参考文献列表 → [{ label, text, page, x0, y, x1, bottom }]。有编号就按编号切分，没有编号就按悬挂缩进切分
    function readRefs() {
      const ls = blocks.filter((b) => b.ref).flatMap((b) => b.lines.map((l, i) => ({ l, page: b.page, first: i === 0 })));
      if (!ls.length) return [];
      const starts = new Map(); // 行号 → 编号
      for (const re of [/^\[(\d{1,3})\]/, /^(\d{1,3})\.\s*(?=\p{L}|$)/u, /^(\d{1,3})\s+(?=\p{Lu})/u, /^\[(\p{Lu}[\p{L}+]*\d{2}[a-z]?)\]/u]) {
        const found = new Map();
        let expect = null;
        ls.forEach(({ l }, i) => {
          const m = l.str.match(re);
          if (!m) return;
          const n = Number(m[1]);
          if (!Number.isNaN(n)) {
            if (expect === null ? n > 1 : n !== expect) return;
            expect = n + 1;
          }
          found.set(i, m);
        });
        if (found.size >= 3 && found.size > starts.size) {
          starts.clear();
          found.forEach((m, i) => starts.set(i, m));
        }
      }
      if (!starts.size) {
        // 同一栏里连续的行分成一组，各组分别找左边界
        const groups = [];
        ls.forEach((e, i) => {
          const p = ls[i - 1];
          if (!p || p.page !== e.page || e.l.y < p.l.y - 2 || e.l.x0 > p.l.x1) groups.push([]);
          groups.at(-1).push(i);
        });
        const lefts = groups.map((g) => Math.min(...g.map((i) => ls[i].l.x0)));
        const hanging = groups.reduce((n, g, k) => n + g.filter((i) => ls[i].l.x0 > lefts[k] + 4).length, 0) > 0.2 * ls.length;
        groups.forEach((g, k) => g.forEach((i) => (hanging ? ls[i].l.x0 < lefts[k] + 2 : ls[i].first) && starts.set(i, null)));
      }
      const refs = [];
      ls.forEach(({ l, page }, i) => {
        if (starts.has(i)) {
          const m = starts.get(i);
          refs.push({ label: m ? m[1] : '', text: l.str.slice(m ? m[0].length : 0).trim(), page, y: l.y - l.size, x0: l.x0, x1: l.x1, bottom: l.y + 0.3 * l.size });
        } else if (refs.length) {
          const r = refs.at(-1);
          if (r.page === page && l.y > r.bottom - l.size) Object.assign(r, { bottom: l.y + 0.3 * l.size, x1: Math.max(r.x1, l.x1) });
          const url = /https?:\/\/\S*[^\s.,]$|https?:\/\/\S*\.$/.test(r.text) && /^[\p{Ll}\d/_-]/u.test(l.str); // 网址在行尾断开
          r.text = url ? r.text + l.str : joinHyphen(r.text, l.str) ?? `${r.text} ${l.str}`;
        }
      });
      return refs.filter((r) => r.text.length > 12);
    }

    // USENIX 封面上标题和网址之间的那几行：“甲, 某大学; 乙 and 丙, 某公司”
    function byline(cover) {
      const big = Math.max(...cover.map((l) => l.size));
      const from = Math.max(...cover.filter((l) => l.size > big - 0.5).map((l) => l.y));
      const link = cover.find((l) => l.y > from && /^https?:/.test(l.str));
      return cover.filter((l) => l.y > from && link && l.y < link.y - 1).sort((x, y) => x.y - y.y).map((l) => l.str).join(' ');
    }

    // 有的模板把标题排成全大写。按正文里最常见的写法还原：LORA → LoRA，IMAGE → Image
    function naturalCase(text, head) {
      if (/\p{Ll}/u.test(text) || text.length < 12) return text;
      const forms = new Map();
      const own = new Set(head.lines);
      for (const l of all) {
        if (own.has(l) || !/\p{Ll}/u.test(l.str)) continue;
        for (const w of l.str.match(/[\p{L}\d]+/gu) || []) {
          const key = w.toLowerCase();
          if (!forms.has(key)) forms.set(key, new Map());
          bump(forms.get(key), w, 1);
        }
      }
      const small = /^(a|an|the|of|for|in|on|at|to|by|via|and|or|with|from|as|is)$/;
      return text.replace(/[\p{L}\d]+/gu, (w, i) => {
        const form = mode(forms.get(w.toLowerCase()) || new Map()) || w.toLowerCase();
        if (form !== form.toLowerCase()) return form;
        const starts = i === 0 || /[:.?!–—]\s*$/.test(text.slice(0, i));
        return small.test(form) && !starts ? form : form[0].toUpperCase() + form.slice(1);
      });
    }

    function toSegments() {
      const segments = [];
      let title = '';
      for (const head of blocks) {
        if (head.linked || head.type === 'skip' || !head.type) continue;
        const chain = [];
        for (let b = head; b; b = b.next) chain.push(b);
        const allBold = head.bold > 0.9;
        const atoms = [];
        const styles = [];
        let text = '';
        let open = null;
        const closeStyle = () => {
          if (open) text += `</g${styles.length}>`;
          open = null;
        };
        for (const b of chain) {
          for (const line of b.lines) {
            const runs = lineRuns(line, isMath);
            runs.forEach((run, i) => {
              const first = run.items[0];
              const plain = !/\p{L}{2}/u.test(first.str);
              const style = run.math || plain ? open : !allBold && isBold(first.font) ? 'bold' : first.mono ? 'mono' : null;
              if (style !== open) {
                const tail = /\s$/.test(text);
                closeStyle();
                if (style) {
                  if ((i ? run.space : text) && !tail) text += ' ';
                  styles.push(style);
                  text += `<g${styles.length}>`;
                  open = style;
                }
              }
              let piece;
              if (run.math) {
                atoms.push({ page: b.page, text: run.items.map((x) => x.str).join('').trim(), size: line.size, y: line.y, ...mathBox(run, line, pages[b.page].shapes) });
                piece = `<x${atoms.length}/>`;
              } else piece = run.items.map((x) => x.str).join('');
              if (i === 0 && text) {
                const joined = run.math ? null : joinHyphen(text, piece);
                if (joined !== null) text = joined;
                else text += (/[\s>]$/.test(text) && !/<\/g\d+>$|\/>$/.test(text) ? '' : ' ') + piece;
              } else text += (run.space && !/(\s|<g\d+>)$/.test(text) ? ' ' : '') + piece;
            });
          }
        }
        closeStyle();
        text = text.replace(/\s+/g, ' ').trim();

        const marker = text.match(BULLET) || (head.type === 'prose' && text.match(NUMBERED));
        const prefix = marker ? marker[0].trim() : '';
        if (marker) text = text.slice(marker[0].length);
        if (words(PT.plainText(text)) < 1) continue;

        const parts = chain.map((b) => {
          const col = columnOf(b);
          const single = b.lines.length === 1;
          const ref = col || { x0: b.x0, x1: b.x1 };
          const mid = (b.x0 + b.x1) / 2;
          const spread = Math.max(...b.lines.map((l) => l.x0)) - b.x0 > 3;
          const sameCenter = b.lines.every((l) => Math.abs(center(l) - mid) < 2.5);
          // 有的论文版心不在纸张正中，所以也和各栏合起来的中线比较
          const cols = columns[b.page];
          const mids = [pages[b.page].width / 2];
          if (cols.length) mids.push((Math.min(...cols.map((c) => c.x0)) + Math.max(...cols.map((c) => c.x1))) / 2);
          const pageMid = mids.some((m) => Math.abs(mid - m) < 3);
          const centered = (single || spread) && sameCenter && ((col && b.x0 > col.x0 + 8 && Math.abs(mid - (col.x0 + col.x1) / 2) < 4) || (!col && (pageMid || (!single && spread))));
          let { x0, x1 } = b;
          if (centered) {
            const half = Math.max((x1 - x0) / 2, Math.min(mid - ref.x0, ref.x1 - mid));
            x0 = mid - half;
            x1 = mid + half;
          } else if (col && (single || head.type !== 'prose')) x1 = Math.max(x1, col.x1);
          const left = b.lines.length > 1 ? Math.min(...b.lines.slice(1).map((l) => l.x0)) : b.lines[0].x0;
          return {
            page: b.page, x0: prefix && !single ? Math.min(left, x1) : x0, x1, top: b.top, bottom: b.bottom, size: b.size,
            align: centered ? 'center' : head.type === 'prose' || head.type === 'caption' ? 'justify' : 'left',
            indent: prefix ? 0 : Math.max(0, b.lines[0].x0 - left), prefixX: b.lines[0].x0,
            lines: b.lines.map((l) => coverOf(l, pages[b.page].shapes)), caps: b.lines.map((l) => l.cap).filter(Boolean),
          };
        });
        if (head.type === 'title') title = naturalCase(PT.plainText(text), head);
        segments.push({ id: segments.length + 1, text, atoms, styles, prefix, parts, bold: allBold, type: head.type });
      }
      const i = segments.findIndex((s) => /^abstract\b/i.test(PT.plainText(s.text)));
      const abs = i < 0 ? null : PT.plainText(segments[i].text).length > 40 ? segments[i] : segments[i + 1];
      return { segments, title, abstract: abs ? PT.plainText(abs.text).slice(0, 2000) : '', body, blocks, front, source: source.names, people: front ? source.people(byline(lines[0])) : [], head: lines.slice(0, front + 2).flat().map((l) => l.str).join('\n').slice(0, 12000), refs: readRefs(), arxiv: pages[0].aside.match(/arXiv:\s*((?:[a-z-]+\/)?\d{4}\.?\d{3,5})/i)?.[1] || '' };
    }
  };
})();
