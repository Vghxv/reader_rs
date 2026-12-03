// Reading order of notes. Must match `Note::sort_key` in src/notes.rs.
//
// Coordinates everywhere in the notes file are fractions of the page (0..1), origin at the
// page's top-left as displayed. Pages are 1-based.

/** @returns {[number, number]} [page, top] */
export function sortKey(note) {
  const a = note.anchors?.[0];
  if (a) {
    let top = Infinity;
    for (const r of a.rects ?? []) top = Math.min(top, r[1], r[3]);
    return [a.page, Number.isFinite(top) ? top : 0];
  }
  if (note.pos) return [note.pos.page, note.pos.y];
  return [Number.MAX_SAFE_INTEGER, Infinity];
}

export function compareKeys(a, b) {
  return a[0] - b[0] || a[1] - b[1];
}

export function compareNotes(a, b) {
  return (
    compareKeys(sortKey(a), sortKey(b)) ||
    cmpStr(a.created ?? '', b.created ?? '') ||
    cmpStr(a.id, b.id)
  );
}

function cmpStr(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortNotes(notes) {
  return [...notes].sort(compareNotes);
}

export function isLoose(note) {
  return !note.anchors || note.anchors.length === 0;
}

/** Index of the first note whose key is at or after `key` (notes must be sorted). */
export function firstAtOrAfter(sorted, key) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (compareKeys(sortKey(sorted[mid]), key) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const STEP = 0.02; // how far from a neighbour a loose block goes when there's room

/**
 * Position for a new loose block inserted right after `sorted[index]`
 * (index -1 = before the first note). `fallback` is used when there are no notes at all.
 * @returns {{page: number, y: number}}
 */
export function loosePosAfter(sorted, index, fallback = { page: 1, y: 0 }) {
  const prev = index >= 0 ? sortKey(sorted[index]) : null;
  const next = index + 1 < sorted.length ? sortKey(sorted[index + 1]) : null;
  if (!prev && !next) return { ...fallback };
  if (!prev) {
    const [page, y] = next;
    return { page, y: Math.max(0, y - STEP) };
  }
  const [page, y] = prev;
  if (next && next[0] === page) {
    return { page, y: (y + next[1]) / 2 };
  }
  return { page, y: Math.min(1, y + Math.min(STEP, (1 - y) / 2)) };
}
