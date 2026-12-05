// Document view: every note as one continuous editor. In reading order (with page dividers)
// or grouped by tag / colour (with group headings). The cursor leads (moving into a note brings
// its highlight into view); in reading order, the notes also follow the PDF as you scroll it.
import { linking } from '../linking.js';
import { NoteEditor } from '../note_editor.js';
import { firstAtOrAfter, isLoose, loosePosAfter, sortKey } from '../order.js';
import { EdgeMarker, toast } from '../ui.js';
import { reducedMotion } from '../pdf_view.js';
import { filter } from '../filter.js';
import { groupNotes, groupLabel, groupId, noteColor } from '../tags.js';

const SEP = '\u0000';

export class DocumentView {
  name = 'document';
  /** 'reading' | 'tag' | 'color' */
  mode = 'reading';
  #blocks = new Map(); // key → {el, editor, id, group}
  #seq = []; // block keys in display order
  #off = [];
  #raf = 0;
  #pendingArrange = false;

  constructor({ pdfView, store, onKey, onModeChange }) {
    this.pdf = pdfView;
    this.store = store;
    this.onKey = onKey;
    this.onModeChange = onModeChange;
    this.wrap = document.getElementById('docWrap');
    this.pane = document.getElementById('docPane');
    this.splitter = document.getElementById('splitter');
    this.modeBar = document.getElementById('docMode');
    this.marker = new EdgeMarker(this.wrap);
    for (const b of this.modeBar.querySelectorAll('button')) {
      b.addEventListener('click', () => {
        this.setMode(b.dataset.mode);
        this.onModeChange?.(this.mode);
      });
    }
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
    on(this.store, 'meta', () => this.mode === 'color' && this.#arrange());
    on(filter, 'change', () => this.#paintDim());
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

  setMode(mode) {
    const m = ['reading', 'tag', 'color'].includes(mode) ? mode : 'reading';
    for (const b of this.modeBar.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
    if (m === this.mode) return;
    this.mode = m;
    if (!this.wrap.hidden) {
      this.build();
      this.pane.scrollTop = 0;
    }
  }

  build() {
    for (const { editor } of this.#blocks.values()) editor.stop();
    this.#blocks.clear();
    this.#arrange();
  }

  #blocksOf(id) {
    const out = [];
    for (const b of this.#blocks.values()) if (b.id === id) out.push(b);
    return out;
  }

  #firstBlock(id) {
    for (const k of this.#seq) {
      const b = this.#blocks.get(k);
      if (b?.id === id) return b;
    }
    return null;
  }

  #editingBlock() {
    for (const b of this.#blocks.values()) if (b.editor.editing) return b;
    return null;
  }

  /** Puts blocks and dividers/headings in order, reusing existing blocks. */
  #arrange() {
    this.#pendingArrange = false;
    const editing = this.#editingBlock();
    const editingKey = editing && [...this.#blocks].find(([, b]) => b === editing)?.[0];
    const sel = editing && [editing.editor.ta.selectionStart, editing.editor.ta.selectionEnd];

    const doc = document.createElement('div');
    doc.className = 'doc';
    doc.classList.toggle('grouped', this.mode !== 'reading');
    const notes = this.store.notes;
    const seq = [];
    const place = (n, group) => {
      const key = group ? `${groupId(group)}${SEP}${n.id}` : n.id;
      const b = this.#blocks.get(key) ?? this.#makeBlock(n, key, group);
      seq.push(key);
      doc.append(b.el);
    };

    if (!notes.length) doc.append(this.#emptyState());
    if (this.mode === 'reading') {
      let page = null;
      for (const n of notes) {
        const [p] = sortKey(n);
        if (p !== page) {
          page = p;
          doc.append(this.#divider(p));
        }
        place(n, null);
      }
    } else {
      for (const { group, notes: members } of groupNotes(notes, this.mode)) {
        doc.append(this.#groupHead(group, members.length));
        for (const n of members) place(n, group);
      }
    }

    const alive = new Set(seq);
    for (const [k, b] of [...this.#blocks]) {
      if (!alive.has(k)) {
        if (b !== editing) b.editor.stop();
        this.#blocks.delete(k);
      }
    }
    this.#seq = seq;
    this.pane.replaceChildren(doc);

    // Keep typing where you were (or in the same note's first copy if its group moved).
    if (editing) {
      const again = (editingKey && alive.has(editingKey) && this.#blocks.get(editingKey)) || this.#firstBlock(editing.id);
      if (again) {
        again.editor.edit(sel[0]);
        again.editor.ta.setSelectionRange(sel[0], sel[1]);
      }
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

  #groupHead(group, count) {
    const h = document.createElement('h3');
    h.className = 'group-head';
    if (group.kind === 'color') {
      const dot = document.createElement('span');
      dot.className = `dot c-${group.key}`;
      h.append(dot);
    }
    const name = document.createElement('span');
    name.textContent = groupLabel(group, this.store.colorNames);
    const c = document.createElement('span');
    c.className = 'count';
    c.textContent = String(count);
    h.append(name, c);
    h.title = 'Dim all other notes';
    h.addEventListener('click', () => filter.toggle(group));
    return h;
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

  #makeBlock(note, key, group) {
    const el = document.createElement('section');
    el.className = 'block';
    el.dataset.id = note.id;
    const [page] = sortKey(note);
    const pg = document.createElement('button');
    pg.className = 'block-pg';
    pg.textContent = `p. ${page}`;
    pg.title = 'Show in the PDF';
    pg.addEventListener('mousedown', (e) => e.preventDefault());
    pg.addEventListener('click', () => {
      linking.setActive(note.id, 'doc');
      this.pdf.scrollToNote(this.store.get(note.id), { ifNeeded: false });
    });
    el.append(pg);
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
      onBlur: () => {
        el.classList.remove('editing');
        // A tag or colour edit can move the note to another group; do it once typing is done.
        if (this.#pendingArrange) queueMicrotask(() => this.#pendingArrange && this.#arrange());
      },
      onKey: (e, ed) => this.#onKey(e, ed, key),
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
    const b = { el, editor, id: note.id, group };
    this.#blocks.set(key, b);
    return b;
  }

  #paintDim() {
    for (const b of this.#blocks.values()) b.el.classList.toggle('dim', !filter.matches(this.store.get(b.id)));
  }

  #added({ id, edit }) {
    this.#arrange();
    if (edit) this.#edit(id, 'end');
  }

  #changed({ id, keys }) {
    const note = this.store.get(id);
    for (const b of this.#blocksOf(id)) {
      if (keys.includes('body')) b.editor.render();
      if (keys.includes('color')) b.el.dataset.color = note.color || 'yellow';
      if (filter.dependsOn(keys)) b.el.classList.toggle('dim', !filter.matches(note));
    }
    const regroup = (this.mode === 'tag' && keys.includes('body')) || (this.mode === 'color' && keys.includes('color'));
    if (!regroup) return;
    if (this.#editingBlock()?.id === id) this.#pendingArrange = true;
    else this.#arrange();
  }

  #edit(id, caret) {
    const b = this.#firstBlock(id);
    if (!b) return;
    b.editor.edit(caret);
    b.el.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  #editKey(key, caret) {
    const b = this.#blocks.get(key);
    if (!b) return false;
    b.editor.edit(caret);
    b.el.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    return true;
  }

  /** Puts the caret in the first or last note ('first' | 'last'). False if there are none. */
  editEdge(which) {
    const seq = this.#seq;
    if (!seq.length) return false;
    return which === 'first' ? this.#editKey(seq[0], 'start') : this.#editKey(seq.at(-1), 'end');
  }

  #paintHint(ed, hint) {
    let show = false;
    if (ed.editing && this.mode !== 'color') {
      const c = ed.caretInfo();
      const v = ed.ta.value;
      show = c.collapsed && c.pos === c.len && v.endsWith('\n');
    }
    hint.hidden = !show;
  }

  #mark(cls, { id, prev, source }) {
    if (prev) for (const b of this.#blocksOf(prev)) b.el.classList.remove(cls);
    if (id) for (const b of this.#blocksOf(id)) b.el.classList.add(cls);
    const el = id && this.#firstBlock(id)?.el;
    if (el && cls === 'active' && source === 'keys') {
      el.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
    this.#updateMarker();
  }

  /** Block editor keys: move between blocks like one document; split/merge loose blocks. */
  #onKey(e, ed, key) {
    const plain = !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
    const seq = this.#seq;
    const i = seq.indexOf(key);
    const go = (j, caret) => {
      if (j < 0 || j >= seq.length) return false;
      e.preventDefault();
      return this.#editKey(seq[j], caret);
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
      // Shift+Enter: start a loose block right after this one (in a tag group, it starts with
      // that tag so it stays in the group). Plain Enter is an ordinary new line.
      e.preventDefault();
      if (this.mode === 'color') {
        toast('Thoughts have no colour: switch to Reading order or By tag to add one');
        return;
      }
      const v = ed.ta.value;
      const trimmed = v.replace(/\n+$/, '');
      if (trimmed !== v) this.store.update(ed.id, { body: trimmed });
      const group = this.#blocks.get(key)?.group;
      const body = group?.kind === 'tag' ? `#${group.label ?? group.key} ` : '';
      const pos = loosePosAfter(this.store.notes, this.store.indexOf(ed.id));
      this.store.add({ anchors: [], pos, body }, { edit: true });
      return;
    }
    if (plain && e.key === 'Backspace') {
      const note = this.store.get(ed.id);
      if (isLoose(note) && ed.ta.value === '') {
        e.preventDefault();
        const prevKey = seq[Math.max(0, i - 1)];
        const prevId = this.#blocks.get(prevKey)?.id;
        this.store.remove(ed.id);
        if (prevId && prevId !== ed.id) {
          if (!this.#editKey(prevKey, 'end')) this.#edit(prevId, 'end');
        }
      }
      return;
    }
    this.onKey?.(e, ed);
  }

  /** Scroll follows (reading order only): keep the notes for the top of the visible PDF in view. */
  #follow() {
    cancelAnimationFrame(this.#raf);
    this.#raf = requestAnimationFrame(() => {
      this.#updateMarker();
      if (this.mode !== 'reading') return;
      if (this.pdf.programmaticScroll || this.pane.contains(document.activeElement)) return;
      const notes = this.store.notes;
      if (!notes.length) return;
      const i = Math.min(firstAtOrAfter(notes, this.pdf.visibleTopPos()), notes.length - 1);
      const block = this.#firstBlock(notes[i].id)?.el;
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
    const el = id && this.#firstBlock(id)?.el;
    if (!el) return this.marker.hide();
    const top = el.offsetTop - this.pane.scrollTop;
    const bottom = top + el.offsetHeight;
    if (bottom > 0 && top < this.pane.clientHeight) return this.marker.hide();
    const note = this.store.get(id);
    this.marker.show(top < 0 ? 'up' : 'down', 'note', noteColor(note) ?? '', () =>
      el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' }),
    );
  }

  editorFor(id) {
    return this.#firstBlock(id)?.editor ?? null;
  }
}
