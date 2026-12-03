// Highlights on the PDF: selection → anchors, drawing, hover/click hit-testing, and the
// "it's off-screen" marker for the hovered/active note.
import { mergeLineRects, toFractions, hitRect } from './geometry.js';
import { linking } from './linking.js';
import { isLoose } from './order.js';
import { EdgeMarker } from './ui.js';
import { filter } from './filter.js';

export { COLORS } from './tags.js';

export class Highlights {
  #byPage = new Map(); // page → [{id, rect, color}]
  #pdfHover = null; // note id hovered *in the PDF*
  #raf = 0;

  constructor(pdfView, store) {
    this.pdf = pdfView;
    this.store = store;
    this.marker = new EdgeMarker(document.getElementById('pdfPane'));

    const bus = pdfView.eventBus;
    bus.on('pagerendered', (e) => this.renderPage(e.pageNumber));
    bus.on('textlayerrendered', (e) => this.renderPage(e.pageNumber));

    for (const ev of ['reset', 'added', 'removed', 'reordered']) store.addEventListener(ev, () => this.refresh());
    store.addEventListener('changed', (e) => {
      const keys = e.detail.keys;
      if (keys.includes('color') || keys.includes('anchors') || filter.dependsOn(keys)) this.refresh();
    });
    filter.addEventListener('change', () => this.refresh());

    linking.addEventListener('hover', (e) => this.#mark('hover', e.detail));
    linking.addEventListener('active', (e) => this.#mark('active', e.detail));
    pdfView.container.addEventListener('scroll', () => this.updateMarker(), { passive: true });

    const v = pdfView.viewerEl;
    v.addEventListener('pointermove', (e) => this.#onMove(e));
    v.addEventListener('pointerleave', () => this.#setPdfHover(null));
    v.addEventListener('click', (e) => this.#onClick(e));
  }

  refresh() {
    this.#byPage.clear();
    for (const n of this.store.notes) {
      for (const a of n.anchors ?? []) {
        const list = this.#byPage.get(a.page) ?? [];
        const dim = !filter.matches(n);
        for (const rect of a.rects) list.push({ id: n.id, rect, color: n.color || 'yellow', dim });
        this.#byPage.set(a.page, list);
      }
    }
    for (let p = 1; p <= this.pdf.pageCount; p++) this.renderPage(p);
    this.updateMarker();
  }

  renderPage(n) {
    const div = this.pdf.pageDiv(n);
    if (!div) return;
    let layer = div.querySelector(':scope > .hl-layer');
    const items = this.#byPage.get(n);
    if (!items?.length) {
      layer?.remove();
      return;
    }
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'hl-layer';
    }
    // Just above the page image; PDF.js removes unknown children on re-render, so re-attach.
    const canvas = div.querySelector(':scope > .canvasWrapper');
    if (canvas) {
      if (canvas.nextSibling !== layer) canvas.after(layer);
    } else if (layer.parentNode !== div) {
      div.prepend(layer);
    }
    const frag = document.createDocumentFragment();
    for (const { id, rect, color, dim } of items) {
      const el = document.createElement('div');
      el.className = `hl c-${color}`;
      if (dim) el.classList.add('dim');
      if (id === linking.hovered) el.classList.add('hover');
      if (id === linking.active) el.classList.add('active');
      el.dataset.id = id;
      el.style.left = `${rect[0] * 100}%`;
      el.style.top = `${rect[1] * 100}%`;
      el.style.width = `${(rect[2] - rect[0]) * 100}%`;
      el.style.height = `${(rect[3] - rect[1]) * 100}%`;
      frag.append(el);
    }
    layer.replaceChildren(frag);
  }

  #mark(cls, { id, prev }) {
    if (prev) for (const el of this.pdf.viewerEl.querySelectorAll(`.hl[data-id="${prev}"]`)) el.classList.remove(cls);
    if (id) for (const el of this.pdf.viewerEl.querySelectorAll(`.hl[data-id="${id}"]`)) el.classList.add(cls);
    this.updateMarker();
  }

  /** Note id under a pointer event, if any. */
  hitTest(e) {
    const page = e.target.closest?.('.page');
    if (!page) return null;
    const items = this.#byPage.get(Number(page.dataset.pageNumber));
    if (!items) return null;
    const r = page.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    let best = null;
    let bestArea = Infinity;
    for (const it of items) {
      if (!hitRect(it.rect, x, y, 0.002)) continue;
      const area = (it.rect[2] - it.rect[0]) * (it.rect[3] - it.rect[1]);
      if (area < bestArea) {
        best = it.id;
        bestArea = area;
      }
    }
    return best;
  }

  #onMove(e) {
    if (e.buttons) return; // selecting text
    cancelAnimationFrame(this.#raf);
    this.#raf = requestAnimationFrame(() => this.#setPdfHover(this.hitTest(e)));
  }

  #setPdfHover(id) {
    if (id === this.#pdfHover) return;
    this.#pdfHover = id;
    this.pdf.viewerEl.classList.toggle('on-highlight', !!id);
    if (id) linking.setHovered(id, 'pdf');
    else if (linking.hovered && !document.querySelector('.card:hover, .block:hover')) linking.setHovered(null, 'pdf');
  }

  #onClick(e) {
    if (!getSelection().isCollapsed) return;
    const id = this.hitTest(e);
    if (id) linking.requestEdit(id);
  }

  /** Shows the edge marker when the hovered/active note's mark is outside the PDF view. */
  updateMarker() {
    const id = linking.focus;
    const note = id && this.store.get(id);
    const ext = note && this.pdf.noteExtent(note);
    if (!ext || this.pdf.isVisible(ext.y0, ext.y1, 0)) return this.marker.hide();
    const up = ext.y1 < this.pdf.container.scrollTop;
    this.marker.show(up ? 'up' : 'down', `p. ${ext.page}`, isLoose(note) ? '' : note.color || 'yellow', () =>
      this.pdf.scrollToNote(note, { ifNeeded: false }),
    );
  }

  /**
   * Reads the current text selection in the PDF.
   * @returns {{anchors: object[], quote: string}|null}
   */
  captureSelection() {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    if (!this.pdf.viewerEl.contains(range.commonAncestorContainer)) return null;

    const pages = new Map(); // pageDiv → {pieces: [{text, span}], rects: []}
    for (const node of textNodesIn(range)) {
      const span = node.parentElement;
      const pageDiv = span?.closest('.page');
      if (!pageDiv || !span.closest('.textLayer')) continue;
      const r = document.createRange();
      r.selectNodeContents(node);
      if (node === range.startContainer) r.setStart(node, range.startOffset);
      if (node === range.endContainer) r.setEnd(node, range.endOffset);
      const text = r.toString();
      if (!text) continue;
      let entry = pages.get(pageDiv);
      if (!entry) {
        entry = { pieces: [], rects: [], box: pageDiv.getBoundingClientRect(), first: r };
        pages.set(pageDiv, entry);
      }
      entry.last = r;
      entry.pieces.push({ text, span });
      for (const cr of r.getClientRects()) {
        entry.rects.push({
          left: cr.left - entry.box.left,
          top: cr.top - entry.box.top,
          right: cr.right - entry.box.left,
          bottom: cr.bottom - entry.box.top,
        });
      }
    }

    const anchors = [];
    for (const [pageDiv, e] of pages) {
      const rects = mergeLineRects(e.rects).map((r) => toFractions(r, e.box.width, e.box.height));
      if (!rects.length) continue;
      const layer = pageDiv.querySelector('.textLayer');
      anchors.push({
        page: Number(pageDiv.dataset.pageNumber),
        rects,
        quote: joinPieces(e.pieces),
        prefix: around(layer, e.first, 'before'),
        suffix: around(layer, e.last, 'after'),
      });
    }
    if (!anchors.length) return null;
    anchors.sort((a, b) => a.page - b.page);
    return { anchors, quote: anchors.map((a) => a.quote).join(' ') };
  }
}

function textNodesIn(range) {
  const root = range.commonAncestorContainer;
  if (root.nodeType === Node.TEXT_NODE) return [root];
  const out = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (range.intersectsNode(n) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
  });
  while (walker.nextNode()) out.push(walker.currentNode);
  return out;
}

/** Joins text-layer pieces, adding a space where a line break separated two spans. */
function joinPieces(pieces) {
  let out = '';
  let prevSpan = null;
  for (const { text, span } of pieces) {
    if (prevSpan && prevSpan !== span && !/\s$/.test(out) && !/^\s/.test(text)) {
      const a = prevSpan.getBoundingClientRect();
      const b = span.getBoundingClientRect();
      if (Math.abs(a.top - b.top) > Math.min(a.height, b.height) / 2) out += ' ';
    }
    out += text;
    prevSpan = span;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function around(layer, r, side) {
  if (!layer) return '';
  try {
    const x = document.createRange();
    if (side === 'before') {
      x.setStart(layer, 0);
      x.setEnd(r.startContainer, r.startOffset);
      return x.toString().replace(/\s+/g, ' ').slice(-32);
    }
    x.setStart(r.endContainer, r.endOffset);
    x.setEnd(layer, layer.childNodes.length);
    return x.toString().replace(/\s+/g, ' ').slice(0, 32);
  } catch {
    return '';
  }
}
