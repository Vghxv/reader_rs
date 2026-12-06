// One note body. Shows rendered Markdown + math; turns into an auto-growing textarea while
// you type. Used by both views so editing feels identical everywhere.
import { renderMarkdown } from './markdown.js';
import { tagSuggest } from './tag_suggest.js';
import { filter } from './filter.js';
import { isLoose } from './order.js';

export class NoteEditor {
  ta = null;

  /**
   * @param {object} note
   * @param {{store, onKey?: (e: KeyboardEvent, ed: NoteEditor) => void,
   *          onFocus?: (ed: NoteEditor) => void, onBlur?: (ed: NoteEditor) => void,
   *          onCaret?: (ed: NoteEditor) => void}} opts  onCaret: the text or caret may have moved
   */
  constructor(note, opts) {
    this.id = note.id;
    this.opts = opts;
    this.placeholder = isLoose(note) ? 'Write a thought' : 'Add a note';
    this.el = document.createElement('div');
    this.el.className = 'ne';
    this.view = document.createElement('div');
    this.view.className = 'ne-view';
    this.view.addEventListener('click', (e) => {
      if (e.target.closest('a')) return;
      const tag = e.target.closest('.tag');
      if (tag) {
        filter.toggle({ kind: 'tag', key: tag.dataset.tag, label: tag.textContent.slice(1) });
        return;
      }
      this.edit(caretFromClick(this.view, e, this.body.length));
    });
    this.el.append(this.view);
    this.render();
  }

  get body() {
    return this.opts.store.get(this.id)?.body ?? '';
  }

  get editing() {
    return this.ta !== null;
  }

  render() {
    if (this.ta) {
      if (this.ta.value !== this.body) {
        this.ta.value = this.body;
        this.#autosize();
      }
      return;
    }
    const body = this.body;
    if (body.trim()) {
      this.view.innerHTML = renderMarkdown(body);
      this.view.classList.remove('empty');
    } else {
      this.view.textContent = this.placeholder;
      this.view.classList.add('empty');
    }
  }

  /** @param {'start'|'end'|number|{line: 'first'|'last', col: number}} caret */
  edit(caret = 'end') {
    if (!this.ta) {
      const ta = document.createElement('textarea');
      ta.className = 'ne-ta';
      ta.rows = 1;
      ta.spellcheck = true;
      ta.value = this.body;
      ta.setAttribute('aria-label', 'Note');
      const suggest = () => tagSuggest.update(ta, this.opts.store.notes, caretBox);
      ta.addEventListener('input', () => {
        this.#autosize();
        this.opts.store.update(this.id, { body: ta.value });
        suggest();
        this.opts.onCaret?.(this);
      });
      ta.addEventListener('click', () => {
        suggest();
        this.opts.onCaret?.(this);
      });
      ta.addEventListener('keyup', (e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') suggest();
        this.opts.onCaret?.(this);
      });
      ta.addEventListener('keydown', (e) => {
        if (tagSuggest.handleKey(e)) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          ta.blur();
          return;
        }
        this.opts.onKey?.(e, this);
      });
      ta.addEventListener('blur', () => {
        tagSuggest.close();
        this.stop();
      });
      ta.addEventListener('focus', () => this.opts.onFocus?.(this));
      this.view.replaceWith(ta);
      this.ta = ta;
      this.#autosize();
    }
    this.ta.focus({ preventScroll: true });
    this.setCaret(caret);
    this.opts.onCaret?.(this);
  }

  stop() {
    if (!this.ta) return;
    const ta = this.ta;
    this.ta = null;
    this.opts.store.endTyping?.();
    ta.replaceWith(this.view);
    this.render();
    this.opts.onCaret?.(this);
    this.opts.onBlur?.(this);
  }

  setCaret(spec) {
    const ta = this.ta;
    if (!ta) return;
    const v = ta.value;
    let pos;
    if (spec === 'start') pos = 0;
    else if (spec === 'end') pos = v.length;
    else if (typeof spec === 'number') pos = Math.min(spec, v.length);
    else if (spec?.line === 'first') {
      const end = v.indexOf('\n');
      pos = Math.min(spec.col, end < 0 ? v.length : end);
    } else if (spec?.line === 'last') {
      const start = v.lastIndexOf('\n') + 1;
      pos = Math.min(start + spec.col, v.length);
    } else pos = v.length;
    ta.setSelectionRange(pos, pos);
  }

  /** Where the caret is, in terms the block editor cares about. */
  caretInfo() {
    const ta = this.ta;
    const pos = ta.selectionStart;
    const v = ta.value;
    const top = caretTop(ta, pos);
    return {
      pos,
      len: v.length,
      collapsed: ta.selectionStart === ta.selectionEnd,
      col: pos - (v.lastIndexOf('\n', pos - 1) + 1),
      onFirstLine: Math.abs(top - caretTop(ta, 0)) < 2,
      onLastLine: Math.abs(top - caretTop(ta, v.length)) < 2,
    };
  }

  #autosize() {
    const ta = this.ta;
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight + 2}px`;
  }
}

// --- caret geometry via a hidden mirror element -------------------------------------
let mirror = null;
const COPY = [
  'boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing',
  'wordSpacing', 'textIndent', 'tabSize', 'fontVariantLigatures',
];

function caretTop(ta, pos) {
  return caretBox(ta, pos).top;
}

/** Caret position inside a textarea, relative to its top-left corner. */
function caretBox(ta, pos) {
  if (!mirror) {
    mirror = document.createElement('div');
    Object.assign(mirror.style, {
      position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px',
      whiteSpace: 'pre-wrap', overflowWrap: 'break-word', borderStyle: 'solid',
    });
    document.body.append(mirror);
  }
  const cs = getComputedStyle(ta);
  for (const p of COPY) mirror.style[p] = cs[p];
  mirror.style.width = `${ta.offsetWidth}px`;
  mirror.textContent = ta.value.slice(0, pos);
  const span = document.createElement('span');
  span.textContent = ta.value.slice(pos) || '.';
  mirror.append(span);
  const lineHeight = parseFloat(getComputedStyle(ta).lineHeight) || 20;
  return { top: span.offsetTop, left: span.offsetLeft, height: lineHeight };
}

/** Best-effort caret position for a click on rendered Markdown: the end, unless the
 *  click was in the first line (then the start). Rendered text ≠ source text, so we keep it simple. */
function caretFromClick(view, e, len) {
  const r = view.getBoundingClientRect();
  return e.clientY - r.top < 14 && e.clientX - r.left < 40 ? 0 : len;
}
