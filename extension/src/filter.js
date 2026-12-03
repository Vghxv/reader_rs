// The group currently picked in the Groups panel (or by clicking a #tag). Notes outside it are
// dimmed everywhere (PDF highlights, margin cards, Document view) and J/K skip them.
//
// Events: 'change' detail {group}
import { inGroup, sameGroup } from './tags.js';

class GroupFilter extends EventTarget {
  group = null; // {kind, key?, label?} or null

  set(group) {
    if (sameGroup(group, this.group) || (!group && !this.group)) return;
    this.group = group;
    this.dispatchEvent(new CustomEvent('change', { detail: { group } }));
  }

  toggle(group) {
    this.set(sameGroup(group, this.group) ? null : group);
  }

  clear() {
    this.set(null);
  }

  matches(note) {
    return inGroup(note, this.group);
  }

  /** Does a change to these fields of a note affect whether it matches? */
  dependsOn(keys) {
    if (!this.group) return false;
    const k = this.group.kind;
    if (k === 'tag' || k === 'untagged') return keys.includes('body');
    return keys.includes('color') || keys.includes('anchors');
  }
}

export const filter = new GroupFilter();
