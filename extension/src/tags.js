// Groups: #tags typed in a note body, and the highlight colours (which can be given names).
// Pure functions, shared by the renderer, the Groups panel, the filter and Document view.
import { extractMath } from './math.js';
import { compareNotes, isLoose } from './order.js';

export const COLORS = ['yellow', 'green', 'blue', 'pink'];
export const COLOR_LABELS = { yellow: 'Yellow', green: 'Green', blue: 'Blue', pink: 'Pink' };

// A tag starts with a letter, so "#1" (an issue number) and "# Heading" are not tags.
// It must follow the start of the text, whitespace or opening punctuation, so URL
// fragments ("page.html#intro") are not tags either.
const TAG_BODY = '\\p{L}[\\p{L}\\p{N}_\\-/.]*';
export const TAG_RE = new RegExp(`(^|[\\s(\\[{,;:"'“‘])#(${TAG_BODY})`, 'gu');
/** `#partial` right before the caret (for autocomplete). */
export const TAG_PREFIX_RE = new RegExp(`(?:^|[\\s(\\[{,;:"'“‘])#(\\p{L}[\\p{L}\\p{N}_\\-/.]*)?$`, 'u');

/** Tag spelling cleanup: trailing punctuation is never part of a tag ("#idea." → "idea"). */
export function cleanTag(raw) {
  return raw.replace(/[-/.]+$/u, '');
}

export function tagKey(tag) {
  return tag.toLocaleLowerCase();
}

const tagCache = new Map();

/** Distinct tags in a note body, in order of first appearance (code and math are ignored). */
export function extractTags(body) {
  if (!body || !body.includes('#')) return [];
  const hit = tagCache.get(body);
  if (hit) return hit;
  const text = extractMath(body)
    .text.replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ');
  const seen = new Map();
  for (const m of text.matchAll(TAG_RE)) {
    const tag = cleanTag(m[2]);
    if (tag && !seen.has(tagKey(tag))) seen.set(tagKey(tag), tag);
  }
  const out = [...seen.values()];
  if (tagCache.size > 5000) tagCache.clear();
  tagCache.set(body, out);
  return out;
}

/** Every tag in use: [{key, label, count}] sorted by label. `label` is the first spelling seen. */
export function allTags(notes) {
  const by = new Map();
  for (const n of notes) {
    for (const t of extractTags(n.body)) {
      const k = tagKey(t);
      const e = by.get(k) ?? { key: k, label: t, count: 0 };
      e.count += 1;
      by.set(k, e);
    }
  }
  return [...by.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
}

/** The colour a note counts as for grouping (free-standing thoughts have none). */
export function noteColor(note) {
  return isLoose(note) ? null : note.color || 'yellow';
}

/**
 * Does a note belong to a group?
 * @param {{kind: 'tag'|'untagged'|'color'|'loose', key?: string}|null} group
 */
export function inGroup(note, group) {
  if (!group) return true;
  switch (group.kind) {
    case 'tag':
      return extractTags(note.body).some((t) => tagKey(t) === group.key);
    case 'untagged':
      return extractTags(note.body).length === 0;
    case 'color':
      return noteColor(note) === group.key;
    case 'loose':
      return isLoose(note);
    default:
      return true;
  }
}

/** A group's display name. */
export function groupLabel(group, colorNames = {}) {
  if (!group) return '';
  switch (group.kind) {
    case 'tag':
      return `#${group.label ?? group.key}`;
    case 'untagged':
      return 'No tag';
    case 'color':
      return colorNames[group.key] || COLOR_LABELS[group.key] || group.key;
    case 'loose':
      return 'Free-standing thoughts';
    default:
      return '';
  }
}

/**
 * Splits notes into groups for Document view. Within a group notes stay in reading order.
 * A note with several tags appears under each of them.
 * @param {'tag'|'color'} by
 * @returns {{group: object, notes: object[]}[]} empty groups left out
 */
export function groupNotes(notes, by) {
  const sorted = [...notes].sort(compareNotes);
  const out = [];
  const push = (group) => {
    const members = sorted.filter((n) => inGroup(n, group));
    if (members.length) out.push({ group, notes: members });
  };
  if (by === 'tag') {
    for (const t of allTags(sorted)) push({ kind: 'tag', key: t.key, label: t.label });
    push({ kind: 'untagged' });
  } else {
    for (const c of COLORS) push({ kind: 'color', key: c });
    push({ kind: 'loose' });
  }
  return out;
}

export function sameGroup(a, b) {
  return !!a && !!b && a.kind === b.kind && (a.key ?? null) === (b.key ?? null);
}

/** Stable string id for a group (used as a DOM key). */
export function groupId(g) {
  return g.key ? `${g.kind}:${g.key}` : g.kind;
}
