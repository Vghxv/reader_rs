// The notes in memory (single source of truth) and saving them through the host.
//
// Events (CustomEvent on the store):
//   'reset'                       – whole set replaced (load, reload, adopt)
//   'added'    {id, edit}         – a note was added (edit: open it for typing)
//   'removed'  {id, note}
//   'changed'  {id, keys}         – fields changed (keys = changed field names)
//   'reordered'                   – reading order may have changed
//   'status'   {status}           – 'saved' | 'unsaved' | 'saving' | 'offline' | 'conflict'
//   'conflict'                    – the file changed elsewhere; autosave paused
//   'meta'     {keys}             – file-level settings changed (colour names)
import { sortNotes } from './order.js';

const SAVE_DELAY = 400;
const RETRY_DELAY = 5000;
const HISTORY_MAX = 200;

export function newId() {
  return `n_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export class Store extends EventTarget {
  pdfUrl = null;
  doc = null;
  mtime = null;
  notes = []; // sorted
  #byId = new Map();
  #timer = null;
  #saving = false;
  #again = false;
  #dirty = false;
  #blocked = false;
  #undo = []; // [{snap, label}] states to go back to
  #redo = [];
  #lastTouch = null; // coalesces one typing session in one note into one undo step
  status = 'saved';

  constructor(host) {
    super();
    this.host = host;
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  #setStatus(status) {
    if (status === this.status) return;
    this.status = status;
    this.#emit('status', { status });
  }

  #reindex() {
    this.notes = sortNotes(this.doc.notes);
    this.doc.notes = this.notes;
    this.#byId = new Map(this.notes.map((n) => [n.id, n]));
  }

  /** @param loaded response of `load_notes` (or null when the host is unavailable) */
  init({ pdfUrl, pdfInfo, loaded }) {
    this.pdfUrl = pdfUrl;
    this.doc = loaded?.notes ?? { version: 1, pdf: { ...pdfInfo }, notes: [] };
    this.doc.pdf = { ...this.doc.pdf, num_pages: pdfInfo.num_pages };
    this.mtime = loaded?.mtime ?? null;
    this.#blocked = false;
    this.#dirty = false;
    this.#undo = [];
    this.#redo = [];
    this.#lastTouch = null;
    this.#reindex();
    this.#setStatus('saved');
    this.#emit('reset');
  }

  // ------------------------------------------------------------ undo / redo
  #snap() {
    return JSON.stringify({ notes: this.doc.notes, color_names: this.doc.color_names });
  }

  /** Remember the state before a change. Typing in one note counts as one change. */
  #checkpoint(label, touch = null) {
    if (touch && this.#lastTouch === touch) return;
    this.#lastTouch = touch;
    this.#undo.push({ snap: this.#snap(), label });
    if (this.#undo.length > HISTORY_MAX) this.#undo.shift();
    this.#redo = [];
  }

  /** Ends the current typing session, so the next keystroke starts a new undo step. */
  endTyping() {
    this.#lastTouch = null;
  }

  get canUndo() {
    return this.#undo.length > 0;
  }

  get canRedo() {
    return this.#redo.length > 0;
  }

  undo() {
    return this.#travel(this.#undo, this.#redo);
  }

  redo() {
    return this.#travel(this.#redo, this.#undo);
  }

  /** @returns {{label: string, ids: string[]}|null} ids = notes that came back or changed */
  #travel(from, to) {
    const step = from.pop();
    if (!step) return null;
    const before = new Map(this.notes.map((n) => [n.id, JSON.stringify(n)]));
    to.push({ snap: this.#snap(), label: step.label });
    const { notes, color_names } = JSON.parse(step.snap);
    this.doc.notes = notes;
    if (color_names) this.doc.color_names = color_names;
    else delete this.doc.color_names;
    this.#lastTouch = null;
    this.#reindex();
    this.#emit('reset');
    this.#scheduleSave();
    const ids = this.notes.filter((n) => before.get(n.id) !== JSON.stringify(n)).map((n) => n.id);
    return { label: step.label, ids };
  }

  get(id) {
    return this.#byId.get(id);
  }

  indexOf(id) {
    return this.notes.findIndex((n) => n.id === id);
  }

  add(note, { edit = false } = {}) {
    const now = new Date().toISOString();
    const full = { id: newId(), created: now, updated: now, body: '', anchors: [], ...note };
    this.#checkpoint(full.anchors.length ? 'new highlight' : 'new thought');
    this.doc.notes.push(full);
    this.#reindex();
    this.#emit('added', { id: full.id, edit });
    this.#scheduleSave();
    return full;
  }

  update(id, patch) {
    const note = this.#byId.get(id);
    if (!note) return;
    const keys = Object.keys(patch).filter((k) => note[k] !== patch[k]);
    if (!keys.length) return;
    if (keys.length === 1 && keys[0] === 'body') this.#checkpoint('typing', `body:${id}`);
    else this.#checkpoint(keys.includes('color') ? 'colour change' : 'edit');
    Object.assign(note, patch, { updated: new Date().toISOString() });
    if (keys.includes('anchors') || keys.includes('pos')) {
      this.#reindex();
      this.#emit('reordered');
    }
    this.#emit('changed', { id, keys });
    this.#scheduleSave();
  }

  /** Names given to highlight colours in the Groups panel ({yellow: 'Claims', …}). */
  get colorNames() {
    return this.doc?.color_names ?? {};
  }

  setColorName(color, name) {
    const names = { ...this.colorNames };
    const clean = name.trim();
    if ((names[color] ?? '') === clean) return;
    this.#checkpoint('colour name');
    if (clean) names[color] = clean;
    else delete names[color];
    this.doc.color_names = names;
    if (!Object.keys(names).length) delete this.doc.color_names;
    this.#emit('meta', { keys: ['color_names'] });
    this.#scheduleSave();
  }

  remove(id) {
    const note = this.#byId.get(id);
    if (!note) return null;
    this.#checkpoint('delete');
    this.doc.notes = this.doc.notes.filter((n) => n.id !== id);
    this.#reindex();
    this.#emit('removed', { id, note });
    this.#scheduleSave();
    return note;
  }

  #scheduleSave() {
    this.#dirty = true;
    if (this.#blocked) return;
    this.#setStatus('unsaved');
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.flush(), SAVE_DELAY);
  }

  get dirty() {
    return this.#dirty;
  }

  async flush({ force = false } = {}) {
    clearTimeout(this.#timer);
    if (!this.doc || !this.pdfUrl) return;
    if ((!this.#dirty && !force) || (this.#blocked && !force)) return;
    if (this.#saving) {
      this.#again = true;
      return;
    }
    this.#saving = true;
    this.#dirty = false;
    this.#setStatus('saving');
    const snapshot = JSON.parse(JSON.stringify(this.doc));
    try {
      const r = await this.host.call('save_notes', {
        pdf: this.pdfUrl,
        notes: snapshot,
        base_mtime: this.mtime,
        force,
      });
      this.mtime = r.mtime;
      this.#blocked = false;
      await chrome.storage.local.remove(bufferKey(this.pdfUrl));
      this.#setStatus(this.#dirty ? 'unsaved' : 'saved');
    } catch (e) {
      this.#dirty = true;
      if (e.code === 'conflict') {
        this.#blocked = true;
        this.#setStatus('conflict');
        this.#emit('conflict');
      } else {
        this.#setStatus('offline');
        this.#emit('save-error', { error: e });
        await chrome.storage.local.set({
          [bufferKey(this.pdfUrl)]: { doc: snapshot, base_mtime: this.mtime, at: Date.now() },
        });
        this.#timer = setTimeout(() => this.flush(), RETRY_DELAY);
      }
    } finally {
      this.#saving = false;
    }
    if (this.#again) {
      this.#again = false;
      if (this.#dirty) this.flush();
    }
  }

  /** Overwrite whatever is on disk with what is in memory. */
  forceSave() {
    this.#blocked = false;
    this.#dirty = true;
    return this.flush({ force: true });
  }

  /** Unsaved changes left over from a session that could not reach the helper. */
  async takeBuffer() {
    const key = bufferKey(this.pdfUrl);
    const got = (await chrome.storage.local.get(key))[key];
    return got ?? null;
  }

  async dropBuffer() {
    await chrome.storage.local.remove(bufferKey(this.pdfUrl));
  }

  /** Replace the notes with a buffered copy and save it. */
  useDoc(doc) {
    this.doc = doc;
    this.#reindex();
    this.#emit('reset');
    this.#scheduleSave();
  }
}

function bufferKey(url) {
  return `buffer:${url}`;
}
