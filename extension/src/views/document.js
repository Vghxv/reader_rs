// Document view: every note as one continuous editor, in reading order with page dividers.
// The cursor leads (moving into a note brings its highlight into view) and the notes follow the
// PDF as you scroll it. To focus on one tag or colour, pick it as a filter (Groups panel or a
// #tag in a note): the other notes are dimmed.
import { linking } from '../linking.js';
import { NoteEditor } from '../note_editor.js';
import { firstAtOrAfter, isLoose, loosePosAfter, sortKey } from '../order.js';
import { EdgeMarker } from '../ui.js';
import { reducedMotion } from '../pdf_view.js';
import { filter } from '../filter.js';
import { noteColor } from '../tags.js';

export class DocumentView {
  name = 'document';
  #blocks = new Map(); // note id → {el, editor, id}
  #seq = []; // note ids in display order
  #off = [];
  #raf = 0;

  constructor({ pdfView, store, onKey }) {
    this.pdf = pdfView;
    this.store = store;
    this.onKey = onKey;
    this.wrap = document.getElementById('docWrap');
    this.pane = document.getElementById('docPane');
    this.splitter = document.getElementById('splitter');
    this.marker = new EdgeMarker(this.wrap);
  }

  mount(width) {
    document.body.dataset.view = 'document';
    this.wrap.hidden = false;
    this.splitter.hidden = false;
    this.setWidth(width);
    this.pdf.setReservedRight(0);
    this.build();
    const on = (target, type, fn, opts) => {
      target.addEventListener(type, fn, opts);
      this.#off.push(() => target.removeEventListener(type, fn, opts));
    };
    on(this.store, 'reset', () => this.build());
    on(this.store, 'added', (e) => this.#added(e.detail));
    on(this.store, 'removed', () => this.#arrange());
    on(this.store, 'reordered', () => this.#arrange());
    on(this.store, 'changed', (e) => this.#changed(e.detail));
    on(filter, 'change', () => this.#paintFilter());
    on(linking, 'hover', (e) => this.#mark('hover', e.detail));
    on(linking, 'active', (e) => this.#mark('active', e.detail));
    on(linking, 'edit', (e) => this.#edit(e.detail.id, e.detail.caret));
    on(this.pdf.container, 'scroll', () => this.#follow(), { passive: true });
    on(this.pane, 'scroll', () => this.#updateMarker(), { passive: true });
  }

  unmount() {
    for (const off of this.#off) off();
    this.#off = [];
    for (const { editor } of this.#blocks.values()) editor.stop();
    this.#blocks.clear();
    this.#seq = [];
    this.pane.replaceChildren();
    this.wrap.hidden = true;
    this.splitter.hidden = true;
    this.marker.hide();
  }

  setWidth(px) {
    this.wrap.style.width = `${px}px`;
  }

  build() {
    for (const { editor } of this.#blocks.values()) editor.stop();
    this.#blocks.clear();
    this.#arrange();
  }

  #editingBlock() {
    for (const b of this.#blocks.values()) if (b.editor.editing) return b;
    return null;
  }

  /** Puts blocks and page dividers in reading order, reusing existing blocks. */
  #arrange() {
    const editing = this.#editingBlock();
    const sel = editing && [editing.editor.ta.selectionStart, editing.editor.ta.selectionEnd];

    const doc = document.createElement('div');
    doc.className = 'doc';
    const notes = this.store.notes;
    const seq = [];
    if (!notes.length) doc.append(this.#emptyState());
    let page = null;
    for (const n of notes) {
      const [p] = sortKey(n);
      if (p !== page) {
        page = p;
        doc.append(this.#divider(p));
      }
      const b = this.#blocks.get(n.id) ?? this.#makeBlock(n);
      seq.push(n.id);
      doc.append(b.el);
    }

    const alive = new Set(seq);
    for (const [id, b] of [...this.#blocks]) {
      if (!alive.has(id)) {
        if (b !== editing) b.editor.stop();
        this.#blocks.delete(id);
      }
    }
    this.#seq = seq;
    this.pane.replaceChildren(doc);
    this.#paintDividers();

    // Keep typing where you were.
    const again = editing && this.#blocks.get(editing.id);
    if (again) {
      again.editor.edit(sel[0]);
      again.editor.ta.setSelectionRange(sel[0], sel[1]);
    }
    this.#updateMarker();
  }

  #divider(p) {
    const d = document.createElement('div');
    d.className = 'divider';
    d.dataset.page = String(p);
    d.textContent = `p. ${p}`;
    d.title = `Go to page ${p}`;
    d.addEventListener('click', () => this.pdf.scrollToPos(p, 0));
    return d;
  }

  #emptyState() {
    const el = document.createElement('div');
    el.className = 'empty-doc';
    const p = document.createElement('p');
    p.textContent = 'No notes yet. Select text in the PDF and press N, or start writing here.';
    const b = document.createElement('button');
    b.textContent = 'Start writing';
    b.addEventListener('click', () => {
      const [page, y] = this.pdf.visibleTopPos();
      this.store.add({ anchors: [], pos: { page, y } }, { edit: true });
    });
    el.append(p, b);
    return el;
  }

  #makeBlock(note) {
    const el = document.createElement('section');
    el.className = 'block';
    el.dataset.id = note.id;
    if (isLoose(note)) el.classList.add('loose');
    else {
      el.dataset.color = note.color || 'yellow';
      const q = document.createElement('blockquote');
      q.className = 'quote';
      q.textContent = note.anchors.map((a) => a.quote).join(' … ') || '(highlight)';
      q.title = 'Show in the PDF';
      q.addEventListener('mousedown', (e) => e.preventDefault());
      q.addEventListener('click', () => {
        linking.setActive(note.id, 'doc');
        this.pdf.scrollToNote(this.store.get(note.id), { ifNeeded: false });
      });
      el.append(q);
    }
    const editor = new NoteEditor(note, {
      store: this.store,
      placeholder: isLoose(note) ? 'Write a thought' : 'Add a note',
      onFocus: () => {
        el.classList.add('editing');
        linking.setActive(note.id, 'doc');
        // cursor leads: bring its mark into view in the PDF
        this.pdf.scrollToNote(this.store.get(note.id));
      },
      onBlur: () => el.classList.remove('editing'),
      onKey: (e, ed) => this.#onKey(e, ed),
      onCaret: (ed) => this.#paintHint(ed, hint),
    });
    // Shown while the caret sits on an empty last line: the moment you'd want to start something new.
    const hint = document.createElement('div');
    hint.className = 'block-hint';
    hint.hidden = true;
    hint.innerHTML = '<kbd>Shift</kbd> <kbd>Enter</kbd> new thought after this note';
    el.append(editor.el, hint);
    el.addEventListener('mouseenter', () => linking.setHovered(note.id, 'doc'));
    el.addEventListener('mouseleave', () => {
      if (linking.hovered === note.id) linking.setHovered(null, 'doc');
    });
    if (note.id === linking.active) el.classList.add('active');
    el.classList.toggle('dim', !filter.matches(note));
    el.hidden = filter.hides(note);
    const b = { el, editor, id: note.id };
    this.#blocks.set(note.id, b);
    return b;
  }

  #paintFilter() {
    for (const b of this.#blocks.values()) {
      const note = this.store.get(b.id);
      b.el.classList.toggle('dim', !filter.matches(note));
      b.el.hidden = filter.hides(note);
    }
    this.#paintDividers();
  }

  /** Hides page dividers whose notes are all hidden. */
  #paintDividers() {
    let divider = null;
    for (const el of this.pane.querySelector('.doc')?.children ?? []) {
      if (el.classList.contains('divider')) {
        divider = el;
        divider.hidden = true;
      } else if (divider && el.classList.contains('block') && !el.hidden) divider.hidden = false;
    }
  }

  /** Ids of the blocks you can move between (hidden ones are skipped). */
  #visibleSeq() {
    return this.#seq.filter((id) => !this.#blocks.get(id)?.el.hidden);
  }

  #added({ id, edit }) {
    this.#arrange();
    if (edit) this.#edit(id, 'end');
  }

  #changed({ id, keys }) {
    const note = this.store.get(id);
    const b = this.#blocks.get(id);
    if (!b) return;
    if (keys.includes('body')) b.editor.render();
    if (keys.includes('color')) b.el.dataset.color = note.color || 'yellow';
    if (filter.dependsOn(keys) || keys.includes('body')) {
      b.el.classList.toggle('dim', !filter.matches(note));
      const hide = filter.hides(note);
      if (b.el.hidden !== hide) {
        b.el.hidden = hide;
        this.#paintDividers();
      }
    }
  }

  #edit(id, caret) {
    const b = this.#blocks.get(id);
    if (!b) return false;
    b.editor.edit(caret);
    b.el.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    return true;
  }

  /** Puts the caret in the first or last note ('first' | 'last'). False if there are none. */
  editEdge(which) {
    const seq = this.#visibleSeq();
    if (!seq.length) return false;
    return which === 'first' ? this.#edit(seq[0], 'start') : this.#edit(seq.at(-1), 'end');
  }

  #paintHint(ed, hint) {
    let show = false;
    if (ed.editing) {
      const c = ed.caretInfo();
      const v = ed.ta.value;
      show = c.collapsed && c.pos === c.len && v.endsWith('\n');
    }
    hint.hidden = !show;
  }

  #mark(cls, { id, prev, source }) {
    if (prev) this.#blocks.get(prev)?.el.classList.remove(cls);
    const el = id && this.#blocks.get(id)?.el;
    el?.classList.add(cls);
    if (el && cls === 'active' && source === 'keys') {
      el.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
    this.#updateMarker();
  }

  /** Block editor keys: move between blocks like one document; split/merge loose blocks. */
  #onKey(e, ed) {
    const plain = !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
    const seq = this.#visibleSeq();
    const i = seq.indexOf(ed.id);
    const go = (j, caret) => {
      if (j < 0 || j >= seq.length) return false;
      e.preventDefault();
      return this.#edit(seq[j], caret);
    };

    if (plain && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const c = ed.caretInfo();
      if (!c.collapsed) return;
      if (e.key === 'ArrowUp' && c.onFirstLine) go(i - 1, { line: 'last', col: c.col });
      if (e.key === 'ArrowDown' && c.onLastLine) go(i + 1, { line: 'first', col: c.col });
      return;
    }
    if (e.ctrlKey && !e.shiftKey && (e.key === 'Home' || e.key === 'End')) {
      go(e.key === 'Home' ? 0 : seq.length - 1, e.key === 'Home' ? 'start' : 'end');
      return;
    }
    if (e.key === 'Enter' && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      // Shift+Enter: start a loose block right after this one. Plain Enter is an ordinary new
      // line. While a #tag filter is on, the thought starts with that tag so it isn't dimmed.
      e.preventDefault();
      const v = ed.ta.value;
      const trimmed = v.replace(/\n+$/, '');
      if (trimmed !== v) this.store.update(ed.id, { body: trimmed });
      const group = filter.group;
      const body = group?.kind === 'tag' ? `#${group.label ?? group.key} ` : '';
      const pos = loosePosAfter(this.store.notes, this.store.indexOf(ed.id));
      this.store.add({ anchors: [], pos, body }, { edit: true });
      return;
    }
    if (plain && e.key === 'Backspace') {
      const note = this.store.get(ed.id);
      if (isLoose(note) && ed.ta.value === '') {
        e.preventDefault();
        const prevId = seq[Math.max(0, i - 1)];
        this.store.remove(ed.id);
        if (prevId && prevId !== ed.id) this.#edit(prevId, 'end');
      }
      return;
    }
    this.onKey?.(e, ed);
  }

  /** Scroll follows: keep the notes for the top of the visible PDF in view. */
  #follow() {
    cancelAnimationFrame(this.#raf);
    this.#raf = requestAnimationFrame(() => {
      this.#updateMarker();
      if (this.pdf.programmaticScroll || this.pane.contains(document.activeElement)) return;
      const notes = this.store.notes.filter((n) => !filter.hides(n));
      if (!notes.length) return;
      const i = Math.min(firstAtOrAfter(notes, this.pdf.visibleTopPos()), notes.length - 1);
      const block = this.#blocks.get(notes[i].id)?.el;
      if (!block) return;
      const prev = block.previousElementSibling;
      const anchorEl = prev?.classList.contains('divider') ? prev : block;
      const target = Math.max(0, anchorEl.offsetTop - 12);
      if (Math.abs(this.pane.scrollTop - target) > 4) {
        this.pane.scrollTo({ top: target, behavior: reducedMotion() ? 'auto' : 'smooth' });
      }
    });
  }

  /** Marker in the notes pane when the hovered/active note's block is scrolled out of view. */
  #updateMarker() {
    const id = linking.focus;
    const el = id && this.#blocks.get(id)?.el;
    if (!el || el.hidden) return this.marker.hide();
    const top = el.offsetTop - this.pane.scrollTop;
    const bottom = top + el.offsetHeight;
    if (bottom > 0 && top < this.pane.clientHeight) return this.marker.hide();
    const note = this.store.get(id);
    this.marker.show(top < 0 ? 'up' : 'down', 'note', noteColor(note) ?? '', () =>
      el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' }),
    );
  }

  editorFor(id) {
    return this.#blocks.get(id)?.editor ?? null;
  }
}
