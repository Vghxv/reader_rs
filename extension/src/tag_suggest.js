// Tag autocomplete: typing "#" in a note lists the tags already used in this PDF's notes, so
// the same group is always spelled the same way. ↑/↓ pick, Enter or Tab accept, Esc closes.
import { TAG_PREFIX_RE, allTags, tagKey } from './tags.js';

const MAX = 7;

class TagSuggest {
  el = null;
  ta = null;
  items = [];
  index = 0;
  partial = '';

  #ensure() {
    if (this.el) return;
    this.el = document.createElement('ul');
    this.el.id = 'tagSuggest';
    this.el.setAttribute('role', 'listbox');
    this.el.hidden = true;
    this.el.addEventListener('mousedown', (e) => {
      e.preventDefault(); // keep the textarea focused
      const li = e.target.closest('li');
      if (li) this.accept(Number(li.dataset.i));
    });
    document.body.append(this.el);
  }

  get open() {
    return !!this.el && !this.el.hidden;
  }

  /**
   * Re-checks the text before the caret and shows or hides the list.
   * @param {HTMLTextAreaElement} ta
   * @param {object[]} notes all notes (for the tags in use)
   * @param {(ta: HTMLTextAreaElement, pos: number) => {left: number, top: number, height: number}} caretAt
   */
  update(ta, notes, caretAt) {
    const pos = ta.selectionStart;
    if (pos !== ta.selectionEnd) return this.close();
    const m = ta.value.slice(0, pos).match(TAG_PREFIX_RE);
    if (!m) return this.close();
    const partial = m[1] ?? '';
    const want = tagKey(partial);
    const items = allTags(notes)
      .filter((t) => t.key !== want && t.key.startsWith(want))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, MAX);
    if (!items.length) return this.close();
    this.#ensure();
    this.ta = ta;
    this.partial = partial;
    this.items = items;
    this.index = Math.min(this.index, items.length - 1);
    this.el.replaceChildren(
      ...items.map((t, i) => {
        const li = document.createElement('li');
        li.setAttribute('role', 'option');
        li.dataset.i = String(i);
        const name = document.createElement('span');
        name.textContent = `#${t.label}`;
        const count = document.createElement('span');
        count.className = 'count';
        count.textContent = String(t.count);
        li.append(name, count);
        return li;
      }),
    );
    this.#paint();
    this.el.hidden = false;
    const c = caretAt(ta, pos - partial.length - 1);
    const r = ta.getBoundingClientRect();
    const x = Math.min(innerWidth - this.el.offsetWidth - 8, r.left + c.left);
    let y = r.top + c.top + c.height + 2;
    if (y + this.el.offsetHeight > innerHeight - 8) y = r.top + c.top - this.el.offsetHeight - 2;
    this.el.style.left = `${Math.max(8, x)}px`;
    this.el.style.top = `${y}px`;
  }

  #paint() {
    for (const li of this.el.children) {
      li.setAttribute('aria-selected', String(Number(li.dataset.i) === this.index));
    }
  }

  /** @returns {boolean} true if the key was used by the list */
  handleKey(e) {
    if (!this.open || e.target !== this.ta) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const n = this.items.length;
      this.index = (this.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      this.#paint();
    } else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.ctrlKey) {
      this.accept(this.index);
    } else if (e.key === 'Escape') {
      this.close();
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }

  accept(i) {
    const t = this.items[i];
    const ta = this.ta;
    if (!t || !ta) return this.close();
    const pos = ta.selectionStart;
    const start = pos - this.partial.length;
    const after = ta.value.slice(pos);
    const insert = t.label + (/^\s/.test(after) ? '' : ' ');
    ta.setRangeText(insert, start, pos, 'end');
    this.close();
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  close() {
    if (this.el) this.el.hidden = true;
    this.items = [];
    this.index = 0;
  }
}

export const tagSuggest = new TagSuggest();
