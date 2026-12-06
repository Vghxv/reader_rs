// Shared "which note is hovered / active" state. The PDF highlight layer and whichever
// notes view is showing both read and write it, so linking works the same everywhere.
//
// Events (CustomEvent on `linking`):
//   'hover'  detail {id, prev, source}
//   'active' detail {id, prev, source}
//   'edit'   detail {id, caret}     – someone asked the view to open a note for editing
// `source` is 'pdf' | 'margin' | 'doc' | 'keys', so listeners can ignore their own echo.

class Linking extends EventTarget {
  hovered = null;
  active = null;

  setHovered(id, source) {
    if (id === this.hovered) return;
    const prev = this.hovered;
    this.hovered = id;
    this.dispatchEvent(new CustomEvent('hover', { detail: { id, prev, source } }));
  }

  setActive(id, source) {
    if (id === this.active) return;
    const prev = this.active;
    this.active = id;
    this.dispatchEvent(new CustomEvent('active', { detail: { id, prev, source } }));
  }

  /** The note the user is pointing at, falling back to the one they're working in. */
  get focus() {
    return this.hovered ?? this.active;
  }

  requestEdit(id, caret = 'end') {
    this.setActive(id, 'keys');
    this.dispatchEvent(new CustomEvent('edit', { detail: { id, caret } }));
  }
}

export const linking = new Linking();

/** Pointing at `el` (a note's card or block) hovers note `id`; leaving it lets go again. */
export function hoverWith(el, id, source) {
  el.addEventListener('mouseenter', () => linking.setHovered(id, source));
  el.addEventListener('mouseleave', () => {
    if (linking.hovered === id) linking.setHovered(null, source);
  });
}
