// Margin card placement: each card wants to sit at its highlight's height (`target`), but
// cards must not overlap. Without a focused card, cards are pushed down as needed. With
// a focused card, it is pinned at its target; the cards before it move up to make room
// and the cards after it move down (like comments in Google Docs).

/**
 * @param {{id: string, target: number, height: number}[]} items in reading order
 * @param {{gap?: number, focusedId?: string|null}} opts
 * @returns {Map<string, number>} id → top
 */
export function layoutCards(items, { gap = 8, focusedId = null } = {}) {
  const tops = new Array(items.length);
  // Forward pass: natural layout.
  let prevBottom = -Infinity;
  for (let i = 0; i < items.length; i++) {
    tops[i] = Math.max(items[i].target, prevBottom + gap);
    prevBottom = tops[i] + items[i].height;
  }

  const f = focusedId == null ? -1 : items.findIndex((it) => it.id === focusedId);
  if (f >= 0) {
    tops[f] = items[f].target;
    // Cards after the focused one: push down from it.
    let bottom = tops[f] + items[f].height;
    for (let i = f + 1; i < items.length; i++) {
      tops[i] = Math.max(items[i].target, bottom + gap);
      bottom = tops[i] + items[i].height;
    }
    // Cards before it: keep their natural spot unless they would overlap, then move up.
    let limit = tops[f] - gap;
    for (let i = f - 1; i >= 0; i--) {
      tops[i] = Math.min(tops[i], limit - items[i].height);
      limit = tops[i] - gap;
    }
  }

  const out = new Map();
  items.forEach((it, i) => out.set(it.id, tops[i]));
  return out;
}
