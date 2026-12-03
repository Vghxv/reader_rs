// Bookmarks: the PDF's own outline as a tree. Clicking an entry jumps there; the entry for the
// section you're reading is marked as you scroll.
export class Outline {
  #entries = []; // [{row, li, pos: {page, y} | null}] in outline order
  #current = null;
  #raf = 0;

  constructor(panel, pdfView, isShown) {
    this.panel = panel;
    this.pdf = pdfView;
    this.isShown = isShown;
    pdfView.container.addEventListener('scroll', () => this.#schedule(), { passive: true });
  }

  async load() {
    const doc = this.pdf.doc;
    let items = null;
    try {
      items = await doc.getOutline();
    } catch (e) {
      console.warn('outline', e);
    }
    this.#entries = [];
    if (!items?.length) {
      const p = document.createElement('p');
      p.className = 'side-empty';
      p.textContent = 'This PDF has no bookmarks. Use the page box in the toolbar to jump to a page.';
      this.panel.replaceChildren(p);
      return;
    }
    const tree = document.createElement('ul');
    tree.className = 'ol-tree';
    tree.setAttribute('role', 'tree');
    tree.setAttribute('aria-label', 'Bookmarks');
    this.#build(tree, items, 0, []);
    this.panel.replaceChildren(tree);

    // Resolve where each entry points, for page numbers and "you are here".
    const pages = new Map();
    await Promise.all(
      this.#entries.map(async (e) => {
        e.pos = await resolve(doc, e.item.dest, pages).catch(() => null);
        if (e.pos) e.pageEl.textContent = String(e.pos.page);
      }),
    );
    this.update();
  }

  #build(ul, items, depth, parents) {
    for (const item of items) {
      const li = document.createElement('li');
      li.setAttribute('role', 'treeitem');
      const row = document.createElement('div');
      row.className = 'ol-row';
      row.style.setProperty('--depth', String(depth));
      const kids = item.items?.length ? item.items : null;
      const twisty = document.createElement('button');
      twisty.className = 'ol-twisty';
      twisty.tabIndex = -1;
      if (kids) {
        twisty.setAttribute('aria-label', 'Show sections');
        twisty.addEventListener('click', () => setOpen(li, li.getAttribute('aria-expanded') !== 'true'));
      } else twisty.disabled = true;
      const link = document.createElement('button');
      link.className = 'ol-link';
      link.textContent = item.title || '(untitled)';
      if (item.bold) link.style.fontWeight = '600';
      if (item.italic) link.style.fontStyle = 'italic';
      link.addEventListener('click', () => this.#go(item));
      link.addEventListener('keydown', (e) => {
        if (!kids) return;
        if (e.key === 'ArrowRight') setOpen(li, true);
        if (e.key === 'ArrowLeft') setOpen(li, false);
      });
      const pageEl = document.createElement('span');
      pageEl.className = 'ol-page';
      row.append(twisty, link, pageEl);
      li.append(row);
      const entry = { item, row, li, pageEl, parents, pos: null };
      this.#entries.push(entry);
      if (kids) {
        const sub = document.createElement('ul');
        sub.setAttribute('role', 'group');
        li.append(sub);
        setOpen(li, item.count > 0);
        this.#build(sub, kids, depth + 1, [...parents, li]);
      }
      ul.append(li);
    }
  }

  async #go(item) {
    if (item.dest) await this.pdf.linkService.goToDestination(item.dest);
    else if (item.url) window.open(item.url, '_blank', 'noopener');
  }

  #schedule() {
    cancelAnimationFrame(this.#raf);
    this.#raf = requestAnimationFrame(() => this.update());
  }

  /** Marks the section that contains the top of the view. */
  update() {
    if (!this.#entries.length) return;
    const [page, y] = this.pdf.visibleTopPos(this.pdf.container.clientHeight / 4);
    let best = null;
    for (const e of this.#entries) {
      if (!e.pos) continue;
      if (e.pos.page < page || (e.pos.page === page && e.pos.y <= y + 0.005)) {
        if (!best || e.pos.page > best.pos.page || (e.pos.page === best.pos.page && e.pos.y >= best.pos.y)) best = e;
      }
    }
    if (best === this.#current) return;
    this.#current?.row.classList.remove('current');
    this.#current?.row.removeAttribute('aria-current');
    this.#current = best;
    if (!best) return;
    best.row.classList.add('current');
    best.row.setAttribute('aria-current', 'location');
    for (const li of best.parents) setOpen(li, true);
    if (this.isShown()) best.row.scrollIntoView({ block: 'nearest' });
  }
}

function setOpen(li, open) {
  li.setAttribute('aria-expanded', String(open));
}

/** Page and height (fraction from the top) an outline destination points at. */
async function resolve(doc, dest, pages) {
  let d = dest;
  if (typeof d === 'string') d = await doc.getDestination(d);
  if (!Array.isArray(d)) return null;
  const ref = d[0];
  let index = null;
  if (ref && typeof ref === 'object') index = await doc.getPageIndex(ref);
  else if (Number.isInteger(ref)) index = ref;
  if (index == null) return null;
  const page = index + 1;
  const kind = d[1]?.name;
  const top = kind === 'XYZ' ? d[3] : kind === 'FitH' || kind === 'FitBH' ? d[2] : kind === 'FitR' ? d[5] : null;
  if (typeof top !== 'number') return { page, y: 0 };
  if (!pages.has(page)) pages.set(page, doc.getPage(page));
  const [, y0, , y1] = (await pages.get(page)).view;
  return { page, y: Math.min(1, Math.max(0, (y1 - top) / (y1 - y0 || 1))) };
}
