// 选文件夹的弹窗：文件夹树，点父文件夹展开子文件夹，可以当场新建。添加到文献库、移动论文都用它。
(() => {
  const PT = (globalThis.PT ||= {});
  const { el } = PT;

  const CSS = `${PT.BASE_CSS}
    dialog { width: min(400px, calc(100vw - 32px)); padding: 20px 20px 16px; border: 1px solid var(--line); border-radius: 16px; background: var(--bg); color: var(--fg); box-shadow: 0 24px 70px rgb(0 0 0 / .3); font-size: 14px; }
    dialog::backdrop { background: rgb(8 12 26 / .42); }
    h2 { margin: 0; font-size: 16px; line-height: 1.4; font-weight: 650; }
    .what { display: -webkit-box; margin: 4px 0 0; overflow: hidden; color: var(--dim); font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    .tree { height: min(292px, 46vh); margin-top: 14px; padding: 5px; overflow: auto; overscroll-behavior: contain; border: 1px solid var(--line); border-radius: 10px; }
    .node { display: flex; align-items: center; height: 34px; padding: 0 10px 0 calc(4px + var(--depth) * 20px); border-radius: 7px; cursor: pointer; -webkit-user-select: none; user-select: none; }
    .node:hover { background: var(--hover); }
    .node[aria-selected=true] { background: color-mix(in srgb, var(--accent) 15%, var(--bg)); font-weight: 600; }
    .node:focus-visible { outline-offset: -2px; }
    .turn { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; color: var(--dim); border-radius: 6px; }
    .turn.none { visibility: hidden; }
    .turn:hover { background: color-mix(in srgb, var(--fg) 9%, transparent); }
    .turn svg { transition: transform .12s; }
    [aria-expanded=true] > .turn svg { transform: rotate(90deg); }
    .node > .pic { flex: none; margin: 0 9px 0 3px; color: var(--accent); }
    .node .label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .node input { flex: 1; min-width: 0; height: 26px; padding: 0 7px; font: inherit; font-weight: 400; color: inherit; background: var(--bg); border: 1px solid var(--accent); border-radius: 6px; outline: none; }
    .bad { margin: 8px 2px 0; color: var(--danger); font-size: 12.5px; line-height: 1.5; }
    .bad:empty { display: none; }
    .row { display: flex; align-items: center; gap: 9px; margin-top: 16px; }
    .row button { padding: 6px 16px; border: 1px solid var(--line); border-radius: 9px; white-space: nowrap; }
    .row .new { display: inline-flex; align-items: center; gap: 6px; margin-right: auto; padding-inline: 10px 13px; }
    .row .ok { border-color: transparent; background: var(--accent); color: var(--bg); font-weight: 600; }
    .row .ok:hover { background: color-mix(in srgb, var(--accent) 88%, var(--fg)); }
    .row .ok:disabled { opacity: .5; cursor: default; }
    .row :focus-visible { outline-offset: 2px; }`;

  /**
   * title、ok   弹窗标题和确定按钮上的字
   * what        论文标题，或者“3 篇论文”
   * folders     按上下级排好的文件夹 [{ id, name, parent }]
   * current     一开始选中哪个
   * 返回 { id, path }；取消返回 null。新建的文件夹在点确定时才真的建，取消就当没发生过
   */
  PT.pickFolder = ({ title, ok, what = '', folders, current = '' }) => new Promise((resolve) => {
    const LOOSE = T`未分类`;
    const nodes = [{ id: '', name: LOOSE, parent: null }, ...folders.map(({ id, name, parent }) => ({ id, name, parent: folders.some((f) => f.id === parent) ? parent : '' }))];
    const byId = (id) => nodes.find((n) => n.id === id);
    const kids = (id) => nodes.filter((n) => n.id && n.parent === id); // “未分类”和最外层的文件夹并排，不算它们的上级
    const parents = (n) => (n?.parent ? [byId(n.parent), ...parents(byId(n.parent))] : []);
    const pathOf = (n) => [n, ...parents(n)].reverse().map((x) => x.name).join(' / ');
    let picked = byId(current) ? current : '';
    const open = new Set(parents(byId(picked)).map((n) => n.id));
    let naming = null; // 正在起名字的新文件夹
    let made = 0;
    let result = null;
    let last = null; // 上一下点的是哪一行

    const host = document.createElement('paper-translator-ask');
    const tree = el('div', 'tree');
    tree.setAttribute('role', 'tree');
    tree.setAttribute('aria-label', T`文件夹`);
    const bad = el('p', 'bad');
    const create = Object.assign(el('button', 'new', PT.icon('plus', 14), T`新建文件夹`), { type: 'button', onclick: () => add() });
    const cancel = Object.assign(el('button', '', T`取消`), { type: 'button', onclick: () => box.close() });
    const yes = Object.assign(el('button', 'ok', ok), { type: 'button', onclick: () => submit() });
    const box = el('dialog', '', el('h2', '', title), what && el('p', 'what', what), tree, bad, el('div', 'row', create, cancel, yes));
    box.setAttribute('aria-label', title);

    /** 现在看得见的行，从上到下 */
    const shown = () => {
      const walk = (id, depth) => kids(id).flatMap((n) => [{ n, depth }, ...(open.has(n.id) ? walk(n.id, depth + 1) : [])]);
      return [{ n: byId(''), depth: 0 }, ...walk('', 0)];
    };

    function draw(focus = false) {
      const top = tree.scrollTop;
      tree.replaceChildren(...shown().map(({ n, depth }) => {
        const more = n.id && kids(n.id).length > 0;
        const turn = el('span', more ? 'turn' : 'turn none', more ? PT.icon('right', 14) : '');
        const pic = PT.icon('shelf', 16);
        pic.classList.add('pic');
        const row = el('div', 'node', turn, pic, n === naming ? nameBox(n) : el('span', 'label', n.name));
        row.style.setProperty('--depth', depth);
        row.setAttribute('role', 'treeitem');
        row.setAttribute('aria-level', depth + 1);
        row.setAttribute('aria-selected', n.id === picked);
        if (more) row.setAttribute('aria-expanded', open.has(n.id));
        row.title = n === naming ? '' : n.name;
        row.tabIndex = n.id === picked && n !== naming ? 0 : -1;
        if (n === naming) return row;
        row.onclick = (e) => {
          if (naming && !settle()) return;
          const hit = more && e.target.closest('.turn') ? 'turn' : 'row';
          // 每点一下都会重画，两下点的不是同一个元素，收不到 dblclick，所以看点击次数
          if (hit === 'row' && e.detail === 2 && last === n) return submit();
          last = hit === 'row' ? n : null;
          const flip = more && (hit === 'turn' || !open.has(n.id) || picked === n.id);
          if (flip) open.has(n.id) ? open.delete(n.id) : open.add(n.id);
          // 收起时，选中的那个不能藏在里面
          if (hit === 'row' || parents(byId(picked)).some((x) => x === n)) picked = n.id;
          draw(true);
        };
        return row;
      }));
      tree.scrollTop = top;
      const now = tree.querySelector('[aria-selected=true]');
      now?.scrollIntoView({ block: 'nearest' });
      if (focus) now?.focus({ preventScroll: true });
    }

    // ---------- 新建 ----------

    function add() {
      if (naming && !settle()) return;
      naming = { id: `new:${++made}`, name: '', parent: picked };
      nodes.splice(1, 0, naming); // 和真的新建一样，排在同级的最前面
      if (picked) open.add(picked);
      picked = naming.id;
      draw();
      const input = tree.querySelector('input');
      input.focus();
      input.select();
    }

    function nameBox() {
      const input = Object.assign(el('input'), { value: T`新文件夹`, maxLength: 40 });
      input.setAttribute('aria-label', T`文件夹名`);
      input.onkeydown = (e) => {
        if (e.isComposing) return; // 输入法选字时的回车不算
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          if (settle()) draw(true);
        } else if (e.key === 'Escape') {
          e.preventDefault(); // 只取消新建，不关弹窗
          e.stopPropagation();
          drop();
          draw(true);
        } else e.stopPropagation(); // 方向键留给输入框
      };
      input.onblur = () => setTimeout(() => naming && input.isConnected && settle() && draw());
      return input;
    }

    function drop() {
      nodes.splice(nodes.indexOf(naming), 1);
      picked = naming.parent;
      naming = null;
      bad.textContent = '';
    }

    /** 名字定下来。空的就不建了；返回能不能继续 */
    function settle() {
      const name = tree.querySelector('input').value.trim();
      if ([LOOSE, '未分类'].includes(name)) {
        bad.textContent = T`“${name}”是固定的文件夹，请换个名字`;
        tree.querySelector('input').focus();
        return false;
      }
      if (!name) drop();
      else naming.name = name;
      naming = null;
      bad.textContent = '';
      return true;
    }

    async function submit() {
      if (naming && !settle()) return;
      yes.disabled = true;
      bad.textContent = '';
      try {
        // 先建上级再建下级；只建起过名字的
        const real = new Map();
        for (const n of nodes.filter((x) => x.id.startsWith('new:')).sort((a, b) => a.id.slice(4) - b.id.slice(4))) real.set(n.id, await PT.api('addFolder', { name: n.name, parent: real.get(n.parent) ?? n.parent }));
        result = { id: real.get(picked) ?? picked, path: pathOf(byId(picked)) };
        box.close();
      } catch (e) {
        yes.disabled = false;
        bad.textContent = e.message;
      }
    }

    // ---------- 键盘 ----------

    tree.onkeydown = (e) => {
      const rows = shown().map((x) => x.n);
      const at = rows.findIndex((n) => n.id === picked);
      const n = rows[at];
      const go = (to) => {
        if (to) picked = to.id;
        draw(true);
      };
      const more = n.id && kids(n.id).length > 0;
      const act = {
        ArrowDown: () => go(rows[at + 1]),
        ArrowUp: () => go(rows[at - 1]),
        ArrowRight: () => (more && !open.has(n.id) ? (open.add(n.id), go()) : more && go(kids(n.id)[0])),
        ArrowLeft: () => (more && open.has(n.id) ? (open.delete(n.id), go()) : n.parent && go(byId(n.parent))),
        Enter: submit,
      }[e.key];
      if (!act) return;
      e.preventDefault();
      act();
    };

    host.attachShadow({ mode: 'closed' }).append(el('style', '', CSS), el('div', 'root', box));
    for (const type of ['keydown', 'keyup', 'keypress', 'mousedown']) host.addEventListener(type, (e) => e.stopPropagation()); // 不惊动页面和别的面板
    const from = document.activeElement;
    let pressed = null; // 在输入框里按下、拖到外面松开，不算点空白处
    box.onmousedown = (e) => (pressed = e.target);
    box.onclick = (e) => {
      const r = box.getBoundingClientRect();
      if (e.target === box && pressed === box && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) box.close();
    };
    box.onclose = () => {
      host.remove();
      from?.focus?.();
      resolve(result);
    };
    document.documentElement.append(host);
    draw();
    box.showModal();
    draw(true);
  });
})();
