// PDF.js viewer setup plus the geometry helpers the rest of the app needs:
// where a page (or a point on it) sits in the scroll area, what's visible, zoom/fit.
import * as pdfjsLib from '../vendor/pdfjs/pdf.min.mjs';

globalThis.pdfjsLib = pdfjsLib; // pdf_viewer.mjs reads the library from here
const { EventBus, PDFLinkService, PDFViewer } = await import('../vendor/pdfjs/pdf_viewer.mjs');

const vendor = (p) => new URL(`../vendor/pdfjs/${p}`, import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = vendor('pdf.worker.min.mjs');

const CSS_UNITS = 96 / 72;
const MIN_SCALE = 0.25;
const MAX_SCALE = 6;
const SIDE_PAD = 28;

export class PdfView extends EventTarget {
  doc = null;
  zoom = 'fit'; // 'fit' or a number (PDF.js scale)
  reservedRight = 0;
  #baseWidth = 612;
  #suppressFollowUntil = 0;

  constructor(container, viewerEl) {
    super();
    this.container = container;
    this.viewerEl = viewerEl;
    this.eventBus = new EventBus();
    this.linkService = new PDFLinkService({ eventBus: this.eventBus });
    this.viewer = new PDFViewer({
      container,
      viewer: viewerEl,
      eventBus: this.eventBus,
      linkService: this.linkService,
      removePageBorders: true,
      annotationMode: pdfjsLib.AnnotationMode.ENABLE,
      annotationEditorMode: pdfjsLib.AnnotationEditorType.DISABLE,
    });
    this.linkService.setViewer(this.viewer);
    // Every jump PDF.js makes (bookmarks, links inside the PDF, page numbers) goes through
    // scrollPageIntoView. Its own version looks for the scrolling element by walking up from the
    // page and stops at the first one whose content overflows; when zoomed in (or with a page
    // wider than the rest) that's #viewer, which doesn't scroll, so nothing moved. Scroll the
    // real container ourselves.
    this.viewer.scrollPageIntoView = (params) => this.scrollToDest(params);
    // Same for named/explicit destinations: PDF.js's version also focuses the target page's text
    // once it's drawn, which scrolls the page back to its top and loses the exact spot.
    this.linkService.goToDestination = (dest) => this.goToDestination(dest);
    new ResizeObserver(() => {
      if (this.doc && this.zoom === 'fit') this.fit();
    }).observe(container);
  }

  async open(data) {
    const task = pdfjsLib.getDocument({
      data,
      cMapUrl: vendor('cmaps/'),
      cMapPacked: true,
      standardFontDataUrl: vendor('standard_fonts/'),
      wasmUrl: vendor('wasm/'),
      iccUrl: vendor('iccs/'),
    });
    this.doc = await task.promise;
    const inited = new Promise((res) => this.eventBus.on('pagesinit', res, { once: true }));
    this.viewer.setDocument(this.doc);
    this.linkService.setDocument(this.doc);
    const first = await this.doc.getPage(1);
    this.#baseWidth = first.getViewport({ scale: 1 }).width;
    await inited;
    this.fit();
    return this.doc;
  }

  get pageCount() {
    return this.doc?.numPages ?? 0;
  }

  get fingerprint() {
    return this.doc?.fingerprints?.[0] ?? '';
  }

  pageDiv(n) {
    return this.viewer.getPageView(n - 1)?.div ?? null;
  }

  /** A page's box in scroll-content coordinates (same space as #notesColumn). */
  pageBox(n) {
    const d = this.pageDiv(n);
    if (!d) return null;
    return {
      top: this.viewerEl.offsetTop + d.offsetTop,
      left: this.viewerEl.offsetLeft + d.offsetLeft,
      width: d.offsetWidth,
      height: d.offsetHeight,
    };
  }

  /** Content y of a point given as (page, fraction of page height). */
  contentY(page, y) {
    const b = this.pageBox(page);
    return b ? b.top + y * b.height : 0;
  }

  /** (page, y) at the top edge of the visible area. */
  visibleTopPos(offset = 24) {
    const y = this.container.scrollTop + offset;
    let lo = 1;
    let hi = this.pageCount;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.pageBox(mid).top <= y) lo = mid;
      else hi = mid - 1;
    }
    const b = this.pageBox(lo);
    if (!b) return [1, 0];
    return [lo, Math.min(1, Math.max(0, (y - b.top) / b.height))];
  }

  /** Is content range [y0, y1] inside the visible area? */
  isVisible(y0, y1, margin = 16) {
    const top = this.container.scrollTop + margin;
    const bottom = this.container.scrollTop + this.container.clientHeight - margin;
    return y0 >= top && y1 <= bottom;
  }

  /** Vertical extent of a note's mark (highlight or loose position) in content coords. */
  noteExtent(note) {
    const a = note.anchors?.[0];
    if (a) {
      const b = this.pageBox(a.page);
      if (!b) return null;
      const ys = a.rects.flatMap((r) => [r[1], r[3]]);
      return { page: a.page, y0: b.top + Math.min(...ys) * b.height, y1: b.top + Math.max(...ys) * b.height };
    }
    if (note.pos) {
      const y = this.contentY(note.pos.page, note.pos.y);
      return { page: note.pos.page, y0: y, y1: y + 1 };
    }
    return null;
  }

  /** Scrolls so the note's mark is about a third from the top (only if it's off-screen). */
  scrollToNote(note, { ifNeeded = true, smooth = true } = {}) {
    const ext = this.noteExtent(note);
    if (!ext) return;
    if (ifNeeded && this.isVisible(ext.y0, ext.y1)) return;
    this.#suppressFollowUntil = performance.now() + 700;
    this.container.scrollTo({
      top: Math.max(0, ext.y0 - this.container.clientHeight / 3),
      behavior: smooth && !reducedMotion() ? 'smooth' : 'auto',
    });
  }

  /** True while a scroll we started ourselves is running (Document view shouldn't follow it). */
  get programmaticScroll() {
    return performance.now() < this.#suppressFollowUntil;
  }

  scrollToPos(page, y, offset = 24) {
    this.container.scrollTop = Math.max(0, this.contentY(page, y) - offset);
  }

  /** Jumps to a destination from a bookmark or a link inside the PDF (name or explicit array). */
  async goToDestination(dest) {
    const doc = this.doc;
    if (!doc) return;
    try {
      const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : await dest;
      if (!Array.isArray(explicit)) return;
      const ref = explicit[0];
      let pageNumber = null;
      if (ref && typeof ref === 'object') pageNumber = doc.cachedPageNumber(ref) || (await doc.getPageIndex(ref)) + 1;
      else if (Number.isInteger(ref)) pageNumber = ref + 1;
      if (!pageNumber || pageNumber < 1 || pageNumber > this.pageCount) return;
      this.scrollToDest({ pageNumber, destArray: explicit });
    } catch (e) {
      console.warn('cannot follow destination', dest, e);
    }
  }

  /**
   * Scrolls to a PDF destination: a page, optionally with a spot on it
   * (destArray like [ref, {name: 'XYZ'}, left, top, zoom], in PDF points). The destination's
   * zoom is ignored so the reader keeps their own zoom.
   */
  scrollToDest({ pageNumber, destArray = null } = {}) {
    const view = this.viewer.getPageView(pageNumber - 1);
    const box = this.pageBox(pageNumber);
    if (!view || !box) return;
    let px = null;
    let py = null;
    switch (destArray?.[1]?.name) {
      case 'XYZ':
        [px, py] = [destArray[2], destArray[3]];
        break;
      case 'FitH':
      case 'FitBH':
        py = destArray[2];
        break;
      case 'FitV':
      case 'FitBV':
        px = destArray[2];
        break;
      case 'FitR':
        [px, py] = [destArray[2], destArray[5]];
        break;
    }
    let top = 0;
    let left = null;
    if (typeof px === 'number' || typeof py === 'number') {
      const [vx, vy] = view.viewport.convertToViewportPoint(px ?? 0, py ?? 0);
      if (typeof py === 'number') top = clamp(vy, 0, box.height);
      if (typeof px === 'number') left = clamp(vx, 0, box.width);
    }
    const c = this.container;
    c.scrollTop = Math.max(0, box.top + top - (top > 0 ? 8 : 0));
    if (left !== null && c.scrollWidth > c.clientWidth) {
      c.scrollLeft = Math.max(0, box.left + left - 8);
    } else if (box.left + box.width > c.scrollLeft + c.clientWidth || box.left < c.scrollLeft) {
      c.scrollLeft = Math.max(0, box.left - 8);
    }
  }

  setReservedRight(px) {
    this.reservedRight = px;
    this.container.style.setProperty('--reserved-right', `${px}px`);
    if (this.zoom === 'fit') this.fit();
  }

  fitScale() {
    const avail = this.container.clientWidth - this.reservedRight - SIDE_PAD * 2;
    return clamp(avail / (this.#baseWidth * CSS_UNITS), MIN_SCALE, MAX_SCALE);
  }

  fit() {
    this.zoom = 'fit';
    this.#applyScale(this.fitScale());
  }

  zoomBy(factor) {
    const cur = this.viewer.currentScale || this.fitScale();
    this.zoom = clamp(Math.round(cur * factor * 100) / 100, MIN_SCALE, MAX_SCALE);
    this.#applyScale(this.zoom);
  }

  setZoom(z) {
    if (z === 'fit' || z == null) this.fit();
    else {
      this.zoom = clamp(z, MIN_SCALE, MAX_SCALE);
      this.#applyScale(this.zoom);
    }
  }

  #applyScale(scale) {
    if (!this.doc || Math.abs(this.viewer.currentScale - scale) < 0.001) return;
    // keep the reading position steady across zoom
    const atTop = this.container.scrollTop === 0;
    const [page, y] = this.visibleTopPos(0);
    this.viewer.currentScale = scale;
    if (!atTop) this.scrollToPos(page, y, 0);
    this.dispatchEvent(new CustomEvent('zoom', { detail: { scale } }));
  }

  get scale() {
    return this.viewer.currentScale;
  }
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

export function reducedMotion() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}
