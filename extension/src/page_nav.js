// The page box in the toolbar: shows the page you're on (by its printed label, like "iv", when
// the PDF has labels) and jumps to the page you type.
import { toast } from './ui.js';
import { clamp } from './util.js';

/**
 * Page number for what was typed: a page label ("iv", "A-3") or a plain number.
 * @param {string[]|null} labels  one per page, or null when the PDF has none worth showing
 * @returns {number|null} 1-based page
 */
export function parsePage(text, labels, pageCount) {
  const t = text.trim();
  if (!t) return null;
  if (labels) {
    const i = labels.findIndex((l) => l.toLowerCase() === t.toLowerCase());
    if (i >= 0) return i + 1;
  }
  const n = Number(t);
  return Number.isInteger(n) ? clamp(n, 1, pageCount) : null;
}

export class PageNav {
  #labels = null;

  constructor(pdfView, { form, input, total }) {
    this.pdf = pdfView;
    this.form = form;
    this.input = input;
    this.total = total;
  }

  /** Reads the PDF's page labels and shows page 1. Call once the PDF is open. */
  async load() {
    this.#labels = await readPageLabels(this.pdf.doc);
    this.paint(1);
  }

  paint(n) {
    const input = this.input;
    const total = this.pdf.pageCount;
    const label = this.#labels?.[n - 1];
    if (document.activeElement !== input) input.value = label || String(n);
    input.dataset.page = String(n);
    input.style.width = `${Math.max(2, String(label || total).length) + 1.5}ch`;
    this.total.textContent = label && label !== String(n) ? `(${n} of ${total})` : `of ${total}`;
  }

  focus() {
    this.input.focus();
  }

  /** Follows scrolling and handles typing in the box. */
  wire() {
    const input = this.input;
    this.pdf.eventBus.on('pagechanging', (e) => this.paint(e.pageNumber));
    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      const n = parsePage(input.value, this.#labels, this.pdf.pageCount);
      if (!n) {
        toast(`No page "${input.value.trim()}"`);
        input.select();
        return;
      }
      this.pdf.scrollToPos(n, 0, 0);
      input.blur();
      this.paint(n);
    });
    input.addEventListener('focus', () => input.select());
    input.addEventListener('blur', () => this.paint(Number(input.dataset.page) || 1));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        input.blur();
      }
    });
  }
}

/** The PDF's page labels, or null if it has none or they are just 1, 2, 3… */
async function readPageLabels(doc) {
  try {
    const labels = await doc.getPageLabels();
    if (labels?.some((l, i) => l !== String(i + 1))) return labels;
  } catch {}
  return null;
}
