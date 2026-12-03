// Turning the browser's selection rectangles into clean highlight bars.

/**
 * Merges rectangles that sit on the same text line and touch (or nearly touch) into one
 * bar per run. Input and output are {left, top, right, bottom} in the same pixel space.
 * @param {{left:number, top:number, right:number, bottom:number}[]} rects
 * @param {{gapFactor?: number}} opts  max horizontal gap, as a multiple of line height
 */
export function mergeLineRects(rects, { gapFactor = 0.8 } = {}) {
  const rs = rects
    .filter((r) => r.right - r.left > 0.5 && r.bottom - r.top > 0.5)
    .map((r) => ({ ...r }))
    .sort((a, b) => a.top - b.top || a.left - b.left);

  // Group into lines: a rect joins a line if they overlap vertically by more than half
  // of the smaller height.
  const lines = [];
  for (const r of rs) {
    const h = r.bottom - r.top;
    const line = lines.find((l) => {
      const overlap = Math.min(l.bottom, r.bottom) - Math.max(l.top, r.top);
      return overlap > 0.5 * Math.min(h, l.bottom - l.top);
    });
    if (line) {
      line.rects.push(r);
      line.top = Math.min(line.top, r.top);
      line.bottom = Math.max(line.bottom, r.bottom);
    } else {
      lines.push({ top: r.top, bottom: r.bottom, rects: [r] });
    }
  }

  const out = [];
  for (const line of lines) {
    const height = line.bottom - line.top;
    const sorted = line.rects.sort((a, b) => a.left - b.left);
    let cur = null;
    for (const r of sorted) {
      if (cur && r.left - cur.right <= gapFactor * height) {
        cur.right = Math.max(cur.right, r.right);
      } else {
        cur = { left: r.left, right: r.right, top: line.top, bottom: line.bottom };
        out.push(cur);
      }
    }
  }
  return out.sort((a, b) => a.top - b.top || a.left - b.left);
}

/** Pixel rect inside a page box → [x0, y0, x1, y1] as fractions of the page, clamped. */
export function toFractions(r, width, height) {
  const c = (v) => Math.min(1, Math.max(0, v));
  const round = (v) => Math.round(v * 1e5) / 1e5;
  return [r.left / width, r.top / height, r.right / width, r.bottom / height].map((v) => round(c(v)));
}

/** Is the point (fractions) inside rect [x0,y0,x1,y1] grown by `pad` (fractions)? */
export function hitRect(rect, x, y, pad = 0) {
  return x >= rect[0] - pad && x <= rect[2] + pad && y >= rect[1] - pad && y <= rect[3] + pad;
}
