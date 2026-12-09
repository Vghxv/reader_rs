// The small toolbar that appears beside text selected in the PDF: highlight colour dots, then
// Note, Highlight, Ask and Read.
import { COLORS, groupLabel } from './tags.js';
import { collapseWs } from './util.js';

const MARGIN = 8; // px from the selection and from the window edges

/** The selected text, whitespace collapsed ('' if nothing is selected). */
export function selectedText() {
  const sel = getSelection();
  return sel && !sel.isCollapsed ? collapseWs(sel.toString()) : '';
}

export class SelectionBar {
  /**
   * @param {HTMLElement} el
   * @param {import('./pdf_view.js').PdfView} pdfView
   * @param {{note: () => void, highlight: () => void, ask: (text: string) => void,
   *          color: (color: string) => void, read: () => void}} on
   */
  constructor(el, pdfView, on) {
    this.el = el;
    this.pdf = pdfView;
    el.addEventListener('mousedown', (e) => e.preventDefault()); // keep the selection
    el.querySelector('[data-act=note]').addEventListener('click', () => on.note());
    el.querySelector('[data-act=highlight]').addEventListener('click', () => on.highlight());
    el.querySelector('[data-act=ask]').addEventListener('click', () => {
      const text = selectedText();
      this.hide();
      on.ask(text);
    });
    el.querySelector('[data-act=read]').addEventListener('click', () => on.read());
    for (const dot of this.#dots()) dot.addEventListener('click', () => on.color(dot.dataset.color));

    const maybeShow = () => setTimeout(() => this.#place(), 0);
    pdfView.viewerEl.addEventListener('mouseup', maybeShow);
    document.addEventListener('keyup', (e) => e.shiftKey && maybeShow());
    document.addEventListener('selectionchange', () => {
      if (getSelection()?.isCollapsed) this.hide();
    });
    pdfView.container.addEventListener('scroll', () => this.hide(), { passive: true });
  }

  get shown() {
    return !this.el.hidden;
  }

  hide() {
    this.el.hidden = true;
  }

  /** Marks the colour new highlights get, and labels each dot with its group name. */
  paintColors(current, colorNames) {
    for (const dot of this.#dots()) {
      const c = dot.dataset.color;
      dot.setAttribute('aria-pressed', String(c === current));
      const label = `${groupLabel({ kind: 'color', key: c }, colorNames)} (${COLORS.indexOf(c) + 1})`;
      dot.title = label;
      dot.setAttribute('aria-label', label);
    }
  }

  #dots() {
    return this.el.querySelectorAll('[data-color]');
  }

  /** Shows the bar by the end of a selection in the PDF, or hides it if there's none. */
  #place() {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return this.hide();
    const range = sel.getRangeAt(0);
    if (!this.pdf.viewerEl.contains(range.commonAncestorContainer)) return this.hide();
    const last = [...range.getClientRects()].filter((r) => r.width > 1).at(-1);
    if (!last) return this.hide();
    const bar = this.el;
    bar.hidden = false;
    const w = bar.offsetWidth;
    const x = Math.min(innerWidth - w - MARGIN, Math.max(MARGIN, last.right - w / 2));
    const below = last.bottom + MARGIN + bar.offsetHeight < innerHeight;
    bar.style.left = `${x}px`;
    bar.style.top = `${below ? last.bottom + MARGIN : last.top - bar.offsetHeight - MARGIN}px`;
  }
}
