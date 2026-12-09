// What's shown. Two independent settings:
// - group: the group picked in the Groups panel (or by clicking a #tag). Notes outside it are
//   dimmed everywhere (PDF highlights, margin cards, Document view) and J/K skip them.
// - hideBare: for highlights with no note text, hide their note box (margin card / Document
//   view block); the highlight itself stays in the PDF. J/K skip them. The active note's box is
//   never hidden, so clicking such a highlight still opens its box to write in. Remembered
//   across PDFs.
//
// Events: 'change' detail {group}
import { inGroup, sameGroup } from './tags.js';
import { isLoose } from './order.js';
import { linking } from './linking.js';

const HIDE_KEY = 'hideBare';

/** A highlight with no note text. */
export function isBare(note) {
  return !!note && !isLoose(note) && !(note.body ?? '').trim();
}

class GroupFilter extends EventTarget {
  group = null; // {kind, key?, label?} or null
  hideBare = localStorage.getItem(HIDE_KEY) === '1';
  #store = null;

  /** Lets the filter look up notes, to re-check the note that just stopped being active. */
  useStore(store) {
    this.#store = store;
    linking.addEventListener('active', (e) => {
      if (!this.hideBare) return;
      const { id, prev } = e.detail;
      if ([id, prev].some((x) => x && isBare(this.#store.get(x)))) this.#emit();
    });
  }

  set(group) {
    if (sameGroup(group, this.group) || (!group && !this.group)) return;
    this.group = group;
    this.#emit();
  }

  toggle(group) {
    this.set(sameGroup(group, this.group) ? null : group);
  }

  clear() {
    this.set(null);
  }

  setHideBare(on) {
    if (on === this.hideBare) return;
    this.hideBare = on;
    if (on) localStorage.setItem(HIDE_KEY, '1');
    else localStorage.removeItem(HIDE_KEY);
    this.#emit();
  }

  matches(note) {
    return inGroup(note, this.group);
  }

  /** Is this note's box hidden (not just dimmed)? Its highlight still shows. */
  hides(note) {
    return this.hideBare && isBare(note) && note.id !== linking.active;
  }

  /**
   * Dims `el` (a note's box) if its note is outside the picked group, hides it if `hides`.
   * @returns {boolean} whether the box was shown or hidden by this
   */
  applyTo(el, note) {
    el.classList.toggle('dim', !this.matches(note));
    const hidden = this.hides(note);
    if (el.hidden === hidden) return false;
    el.hidden = hidden;
    return true;
  }

  /** Does a change to these fields of a note affect whether it matches (is not dimmed)? */
  dependsOn(keys) {
    if (!this.group) return false;
    const k = this.group.kind;
    if (k === 'tag' || k === 'untagged') return keys.includes('body');
    return keys.includes('color') || keys.includes('anchors');
  }

  #emit() {
    this.dispatchEvent(new CustomEvent('change', { detail: { group: this.group } }));
  }
}

export const filter = new GroupFilter();
