// Left sidebar with three tabs: Bookmarks (the PDF's outline), Groups, and Google AI.
// Each tab remembers its own width (Google AI wants more room than a list does).
//
// Events: 'change' detail {open, tab}; 'resize' detail {widths}
export const TABS = ['bookmarks', 'groups', 'ai'];
const MIN = 200;
export const DEFAULT_WIDTHS = { bookmarks: 270, groups: 270, ai: 460 };

export class Sidebar extends EventTarget {
  open = false;
  tab = 'bookmarks';

  constructor(widths = {}) {
    super();
    this.widths = { ...DEFAULT_WIDTHS, ...widths };
    this.el = document.getElementById('sidebar');
    this.splitter = document.getElementById('sideSplitter');
    this.button = document.getElementById('sideBtn');
    for (const b of this.el.querySelectorAll('[role=tab]')) {
      b.addEventListener('click', () => this.show(b.dataset.tab));
    }
    this.el.querySelector('.side-close').addEventListener('click', () => this.hide());
    this.button.addEventListener('click', () => (this.open ? this.hide() : this.show(this.tab)));
    this.#wireSplitter();
  }

  show(tab = this.tab) {
    if (!TABS.includes(tab)) tab = 'bookmarks';
    const changed = !this.open || tab !== this.tab;
    this.open = true;
    this.tab = tab;
    this.#paint();
    if (changed) this.dispatchEvent(new CustomEvent('change', { detail: { open: true, tab } }));
  }

  hide() {
    if (!this.open) return;
    if (this.el.contains(document.activeElement)) document.activeElement.blur();
    this.open = false;
    this.#paint();
    this.dispatchEvent(new CustomEvent('change', { detail: { open: false, tab: this.tab } }));
  }

  /** Opens on `tab`, or closes if it's already showing that tab. */
  toggle(tab) {
    if (this.open && this.tab === tab) this.hide();
    else this.show(tab);
  }

  get width() {
    return this.open ? this.el.offsetWidth + this.splitter.offsetWidth : 0;
  }

  #paint() {
    this.el.hidden = !this.open;
    this.splitter.hidden = !this.open;
    this.button.setAttribute('aria-expanded', String(this.open));
    for (const b of this.el.querySelectorAll('[role=tab]')) {
      const on = b.dataset.tab === this.tab;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    for (const t of TABS) document.getElementById(`panel-${t}`).hidden = t !== this.tab;
    this.el.style.width = `${this.#clamp(this.widths[this.tab])}px`;
  }

  #clamp(w) {
    const max = Math.max(MIN, innerWidth * 0.6);
    return Math.round(Math.min(max, Math.max(MIN, w)));
  }

  #setWidth(w) {
    this.widths[this.tab] = this.#clamp(w);
    this.el.style.width = `${this.widths[this.tab]}px`;
  }

  #wireSplitter() {
    const sp = this.splitter;
    let dragging = false;
    const done = () => this.dispatchEvent(new CustomEvent('resize', { detail: { widths: this.widths } }));
    sp.addEventListener('pointerdown', (e) => {
      dragging = true;
      sp.setPointerCapture(e.pointerId);
      document.body.classList.add('resizing');
    });
    sp.addEventListener('pointermove', (e) => {
      if (dragging) this.#setWidth(e.clientX - this.el.getBoundingClientRect().left);
    });
    sp.addEventListener('pointerup', () => {
      dragging = false;
      document.body.classList.remove('resizing');
      done();
    });
    sp.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      this.#setWidth(this.widths[this.tab] + (e.key === 'ArrowRight' ? 24 : -24));
      done();
    });
  }
}
