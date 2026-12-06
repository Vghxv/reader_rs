// Margin view: one card per note in a column beside the pages, at the height of its
// highlight. Lives inside the PDF scroll area, so cards scroll with the pages for free.
import { layoutCards } from '../layout.js';
import { linking } from '../linking.js';
import { NoteEditor } from '../note_editor.js';
import { isLoose, sortKey } from '../order.js';
import { filter } from '../filter.js';

export const NOTES_WIDTH = 300;
const GUTTER = 36; // space between page edge and cards (the connector lives here)
const GAP = 10;

export class MarginView {
  name = 'margin';
  #cards = new Map(); // id → {el, editor}
  #focusedId = null;
  #raf = 0;
  #off = [];

  constructor({ pdfView, store, onKey }) {
    this.pdf = pdfView;
    this.store = store;
    this.onKey = onKey;
    this.column = document.getElementById('notesColumn');
    this.svg = document.getElementById('connectors');
    this.resize = new ResizeObserver(() => this.layout());
  }

  mount() {
    document.body.dataset.view = 'margin';
    this.column.hidden = false;
    this.svg.removeAttribute('hidden');
    this.pdf.setReservedRight(NOTES_WIDTH + GUTTER * 2);
    this.build();
    const on = (target, type, fn, opts) => {
      target.addEventListener(type, fn, opts);
      this.#off.push(() => target.removeEventListener(type, fn, opts));
    };
    on(this.store, 'reset', () => this.build());
    on(this.store, 'added', (e) => this.#added(e.detail));
    on(this.store, 'removed', (e) => this.#removed(e.detail.id));
    on(this.store, 'reordered', () => this.layout());
    on(this.store, 'changed', (e) => this.#changed(e.detail));
    on(linking, 'hover', (e) => this.#mark('hover', e.detail));
    on(linking, 'active', (e) => this.#mark('active', e.detail));
    on(linking, 'edit', (e) => this.#edit(e.detail));
    on(this.pdf, 'zoom', () => this.layout());
    on(filter, 'change', () => {
      for (const [id, c] of this.#cards) this.#paint(c.el, this.store.get(id));
      this.layout();
    });
    this.pdf.eventBus.on('pagesloaded', this.#layoutCb);
    this.resize.observe(this.pdf.viewerEl);
  }

  unmount() {
    for (const off of this.#off) off();
    this.#off = [];
    this.pdf.eventBus.off('pagesloaded', this.#layoutCb);
    this.resize.disconnect();
    for (const { editor } of this.#cards.values()) editor.stop();
    this.#cards.clear();
    this.column.replaceChildren();
    this.column.hidden = true;
    this.svg.setAttribute('hidden', '');
    this.svg.replaceChildren();
  }

  #layoutCb = () => this.layout();

  build() {
    for (const { editor } of this.#cards.values()) editor.stop();
    this.#cards.clear();
    this.column.replaceChildren();
    for (const n of this.store.notes) this.#makeCard(n);
    this.layout();
  }

  #makeCard(note) {
    const el = document.createElement('article');
    el.className = 'card';
    el.dataset.id = note.id;
    this.#paint(el, note);
    const editor = new NoteEditor(note, {
      store: this.store,
      placeholder: isLoose(note) ? 'Write a thought' : 'Add a note',
      onFocus: () => {
        this.#focusedId = note.id;
        linking.setActive(note.id, 'margin');
        el.classList.add('editing');
        this.layout();
      },
      onBlur: () => {
        if (this.#focusedId === note.id) this.#focusedId = null;
        el.classList.remove('editing');
        this.layout();
      },
      onKey: (e, ed) => this.onKey?.(e, ed),
    });
    el.append(editor.el);
    el.addEventListener('mouseenter', () => linking.setHovered(note.id, 'margin'));
    el.addEventListener('mouseleave', () => {
      if (linking.hovered === note.id) linking.setHovered(null, 'margin');
    });
    if (note.id === linking.active) el.classList.add('active');
    this.#cards.set(note.id, { el, editor });
    this.column.append(el);
    this.resize.observe(el);
    return el;
  }

  #paint(el, note) {
    el.classList.toggle('loose', isLoose(note));
    el.dataset.color = isLoose(note) ? '' : note.color || 'yellow';
    el.classList.toggle('dim', !filter.matches(note));
    el.hidden = filter.hides(note);
  }

  #added({ id, edit }) {
    const note = this.store.get(id);
    this.#makeCard(note);
    this.layout(true);
    if (edit) this.#edit({ id, caret: 'end' });
  }

  #removed(id) {
    const c = this.#cards.get(id);
    if (!c) return;
    this.resize.unobserve(c.el);
    c.el.remove();
    this.#cards.delete(id);
    if (this.#focusedId === id) this.#focusedId = null;
    this.layout();
  }

  #changed({ id, keys }) {
    const c = this.#cards.get(id);
    if (!c) return;
    if (keys.includes('body')) c.editor.render();
    if (filter.dependsOn(keys) || keys.includes('body')) {
      const was = c.el.hidden;
      this.#paint(c.el, this.store.get(id));
      if (c.el.hidden !== was) this.layout();
    }
    if (keys.includes('color') || keys.includes('anchors')) {
      this.#paint(c.el, this.store.get(id));
      this.layout();
    }
  }

  #edit({ id, caret }) {
    const c = this.#cards.get(id);
    if (!c) return;
    const note = this.store.get(id);
    this.pdf.scrollToNote(note);
    c.editor.edit(caret);
  }

  #mark(cls, { id, prev }) {
    if (prev) this.#cards.get(prev)?.el.classList.remove(cls);
    if (id) this.#cards.get(id)?.el.classList.add(cls);
    this.drawConnector();
  }

  /** Recomputes card positions (batched to one per frame unless `now`). */
  layout(now = false) {
    if (now) return this.#doLayout();
    cancelAnimationFrame(this.#raf);
    this.#raf = requestAnimationFrame(() => this.#doLayout());
  }

  #doLayout() {
    if (!this.pdf.doc) return;
    const items = [];
    for (const n of this.store.notes) {
      const c = this.#cards.get(n.id);
      if (!c || c.el.hidden) continue;
      const [page, y] = sortKey(n);
      items.push({ id: n.id, target: this.pdf.contentY(page, y) - 6, height: c.el.offsetHeight });
    }
    const tops = layoutCards(items, { gap: GAP, focusedId: this.#focusedId });
    for (const [id, top] of tops) this.#cards.get(id).el.style.top = `${Math.round(top)}px`;

    // Column sits just right of the widest page.
    let right = 0;
    for (let p = 1; p <= this.pdf.pageCount; p++) {
      const b = this.pdf.pageBox(p);
      if (b) right = Math.max(right, b.left + b.width);
    }
    this.colLeft = right + GUTTER;
    this.column.style.left = `${this.colLeft}px`;
    this.column.style.width = `${NOTES_WIDTH}px`;
    const h = this.pdf.viewerEl.offsetHeight;
    this.column.style.height = `${h}px`;
    this.svg.setAttribute('width', String(this.colLeft + NOTES_WIDTH + GUTTER));
    this.svg.setAttribute('height', String(h));
    this.drawConnector();
  }

  /** The pencil line from a highlight to its card, for the hovered (else active) note. */
  drawConnector() {
    const id = linking.focus;
    const note = id && this.store.get(id);
    const card = id && this.#cards.get(id)?.el;
    if (!note || !card || card.hidden || isLoose(note)) return this.svg.replaceChildren();
    const a = note.anchors[0];
    const box = this.pdf.pageBox(a.page);
    if (!box) return this.svg.replaceChildren();
    // start at the right end of the highlight's first line
    const first = a.rects.reduce((m, r) => (r[1] < m[1] ? r : m), a.rects[0]);
    const x1 = box.left + first[2] * box.width + 2;
    const y1 = box.top + ((first[1] + first[3]) / 2) * box.height;
    const x2 = this.colLeft - 1;
    const y2 = card.offsetTop + 16;
    const dx = Math.max(24, (x2 - x1) / 2);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`);
    path.setAttribute('class', `connector c-${note.color || 'yellow'}`);
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('cx', String(x1));
    dot.setAttribute('cy', String(y1));
    dot.setAttribute('r', '2.5');
    dot.setAttribute('class', `connector-dot c-${note.color || 'yellow'}`);
    this.svg.replaceChildren(path, dot);
  }

  editorFor(id) {
    return this.#cards.get(id)?.editor ?? null;
  }
}
