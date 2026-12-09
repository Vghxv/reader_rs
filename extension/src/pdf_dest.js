// PDF destinations (where a bookmark or a link inside the PDF points): which page, and which spot
// on it. Shared by link-following in pdf_view.js and the Bookmarks panel.
//
// An explicit destination is an array like [pageRef, {name: 'XYZ'}, left, top, zoom], with the
// coordinates in PDF points (origin bottom-left). A named destination is a string to look up.

/** The explicit array for a named or explicit destination, or null. */
export async function explicitDest(doc, dest) {
  const d = typeof dest === 'string' ? await doc.getDestination(dest) : await dest;
  return Array.isArray(d) ? d : null;
}

/** 1-based page an explicit destination points at, or null. */
export async function destPage(doc, explicit) {
  const ref = explicit[0];
  if (ref && typeof ref === 'object') return doc.cachedPageNumber?.(ref) || (await doc.getPageIndex(ref)) + 1;
  if (Number.isInteger(ref)) return ref + 1;
  return null;
}

/**
 * The spot an explicit destination names, in PDF points; `x` or `y` is null when the
 * destination doesn't fix it (e.g. FitH only fixes the top). The zoom is never used: the
 * reader keeps their own.
 * @returns {{x: number|null, y: number|null}}
 */
export function destPoint(explicit) {
  const num = (v) => (typeof v === 'number' ? v : null);
  switch (explicit?.[1]?.name) {
    case 'XYZ':
      return { x: num(explicit[2]), y: num(explicit[3]) };
    case 'FitH':
    case 'FitBH':
      return { x: null, y: num(explicit[2]) };
    case 'FitV':
    case 'FitBV':
      return { x: num(explicit[2]), y: null };
    case 'FitR':
      return { x: num(explicit[2]), y: num(explicit[5]) };
    default:
      return { x: null, y: null };
  }
}
