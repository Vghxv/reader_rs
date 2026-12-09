// The docks around the PDF (left, right, bottom) and their tabs: Bookmarks, Groups, Google AI and
// Document. Drag a tab to reorder it, onto another dock's tabs or body, or onto an edge of the PDF
// to open that dock. Each dock is resized by its splitter. The state itself is dock_model.js.
//
// Events: 'change' detail {state, shown: Set of panels that just came on screen};
//         'resize' detail {widths, height}
import * as model from './dock_model.js';
import { wireSplitter } from './ui.js';

const { DOCKS, PANELS } = model;
const TITLES = {
  bookmarks: ['Bookmarks', 'Bookmarks (B)'],
  groups: ['Groups', 'Groups (G)'],
  ai: ['Google AI', 'Google AI (A)'],
  document: ['Document', 'All notes as one document (V)'],
};
const DRAG_TYPE = 'application/x-reader-panel';

/** Moves `el` under `parent` keeping its state (a loaded iframe, focus) where the browser can. */
function moveInto(parent, el, before = null) {
  if (el.parentElement === parent && el.nextSibling === before) return;
  if (parent.moveBefore) {
    try {
      parent.moveBefore(el, before);
      return;
    } catch {
      // not movable that way (e.g. not connected yet): plain insert below
    }
  }
  parent.insertBefore(el, before);
}

export class Docks extends EventTarget {
  #suppressed = new Set();
  #dragging = null; // panel whose tab is being dragged
  #lastTool = 'bookmarks'; // the toolbar button reopens this one

  /**
   * @param {{state: object, widths: object, height: number, button: HTMLElement}} opts
   *   widths: px per panel when in a side dock; height: px of the bottom dock
   */
  constructor({ state, widths = {}, height = model.DEFAULT_HEIGHT, button }) {
    super();
    this.state = model.normalize(state);
    this.widths = { ...model.DEFAULT_WIDTHS, ...widths };
    this.height = height;
    this.button = button;
    this.main = document.getElementById('main');
    this.dock = {};
    this.strip = {};
    this.body = {};
    this.splitter = {};
    for (const d of DOCKS) {
      const el = document.getElementById(`dock-${d}`);
      this.dock[d] = el;
      this.strip[d] = el.querySelector('.dock-tabs');
      this.body[d] = el.querySelector('.dock-body');
      this.splitter[d] = document.getElementById(`split-${d}`);
      el.querySelector('.dock-close').addEventListener('click', () => this.#set(model.closeDock(this.state, d)));
      this.#wireSplitter(d);
    }
    this.panel = {};
    this.tab = {};
    for (const p of PANELS) {
      this.panel[p] = document.getElementById(`panel-${p}`);
      this.tab[p] = this.#makeTab(p);
    }
    this.zones = document.getElementById('dropZones');
    button.addEventListener('click', () => this.#toggleTools());
    this.#wireDrop();
    addEventListener('resize', () => this.#applySizes());
    this.#paint();
  }

  isVisible(panel) {
    return model.visible(this.state, this.#suppressed).has(panel);
  }

  /** Would be on screen if it weren't suppressed. */
  isOpen(panel) {
    return model.visible(this.state).has(panel);
  }

  show(panel) {
    this.#set(model.show(this.state, panel));
  }

  hide(panel) {
    this.#set(model.hide(this.state, panel, this.#suppressed));
  }

  toggle(panel) {
    this.#set(model.toggle(this.state, panel, this.#suppressed));
  }

  /** Leaves `panel` out (its dock shows another tab, or closes) until unsuppressed. */
  setSuppressed(panel, on) {
    if (this.#suppressed.has(panel) === on) return;
    const before = model.visible(this.state, this.#suppressed);
    if (on) this.#suppressed.add(panel);
    else this.#suppressed.delete(panel);
    this.#changed(before);
  }

  // ------------------------------------------------------------ state → screen
  #set(next) {
    if (next === this.state) return;
    const before = model.visible(this.state, this.#suppressed);
    this.state = next;
    this.#changed(before);
  }

  #changed(before) {
    const now = model.visible(this.state, this.#suppressed);
    for (const p of now) if (p !== 'document') this.#lastTool = p;
    // Focus inside a panel that's going away would be left on an invisible element.
    const focused = PANELS.find((p) => this.panel[p].contains(document.activeElement));
    if (focused && !now.has(focused)) document.activeElement.blur();
    this.#paint();
    const shown = new Set([...now].filter((p) => !before.has(p)));
    this.dispatchEvent(new CustomEvent('change', { detail: { state: this.state, shown } }));
  }

  #paint() {
    const r = model.render(this.state, this.#suppressed);
    for (const d of DOCKS) {
      const { tabs, active, open } = r[d];
      this.dock[d].hidden = !open;
      this.splitter[d].hidden = !open;
      const close = this.strip[d].querySelector('.dock-close');
      // Every tab of the dock, suppressed ones too (hidden), so each keeps its place.
      this.state[d].tabs.forEach((p) => {
        moveInto(this.strip[d], this.tab[p], close);
        if (this.panel[p].parentElement !== this.body[d]) moveInto(this.body[d], this.panel[p]);
      });
      for (const p of this.state[d].tabs) {
        const on = p === active;
        this.tab[p].hidden = !tabs.includes(p);
        this.tab[p].setAttribute('aria-selected', String(on));
        this.tab[p].tabIndex = on ? 0 : -1;
        this.panel[p].hidden = !open || !on;
      }
    }
    const tools = [...model.visible(this.state, this.#suppressed)].some((p) => p !== 'document');
    this.button.setAttribute('aria-expanded', String(tools));
    this.#applySizes();
  }

  /** Sets each open dock's size, fitted so the PDF keeps its minimum. */
  #applySizes(first = null) {
    const r = model.render(this.state, this.#suppressed);
    const want = {
      left: r.left.open ? this.widths[r.left.active] : 0,
      right: r.right.open ? this.widths[r.right.active] : 0,
      bottom: r.bottom.open ? this.height : 0,
    };
    const fit = model.fitSizes(this.#area(), want, first);
    this.dock.left.style.width = `${fit.left}px`;
    this.dock.right.style.width = `${fit.right}px`;
    this.dock.bottom.style.height = `${fit.bottom}px`;
    return fit;
  }

  #area() {
    const bar = (d) => (this.splitter[d].hidden ? 0 : d === 'bottom' ? this.splitter[d].offsetHeight : this.splitter[d].offsetWidth);
    return {
      width: this.main.clientWidth - bar('left') - bar('right'),
      height: this.main.clientHeight - bar('bottom'),
    };
  }

  #toggleTools() {
    const tools = [...model.visible(this.state, this.#suppressed)].filter((p) => p !== 'document');
    if (!tools.length) return this.show(this.#lastTool);
    let s = this.state;
    for (const p of tools) s = model.closeDock(s, model.dockOf(s, p));
    this.#set(s);
  }

  // ------------------------------------------------------------ resizing
  #wireSplitter(d) {
    const box = () => this.dock[d].getBoundingClientRect();
    const resize = (px) => {
      const active = model.render(this.state, this.#suppressed)[d].active;
      if (d === 'bottom') this.height = px;
      else if (active) this.widths[active] = px;
      const fit = this.#applySizes(d);
      // Remember what actually fits, so the next drag starts from what you see.
      if (d === 'bottom') this.height = fit.bottom;
      else if (active) this.widths[active] = fit[d];
    };
    const size = () => (d === 'bottom' ? box().height : box().width);
    wireSplitter(this.splitter[d], {
      axis: d === 'bottom' ? 'y' : 'x',
      drag: {
        left: (x) => resize(x - box().left),
        right: (x) => resize(box().right - x),
        bottom: (y) => resize(box().bottom - y),
      }[d],
      // +px is rightwards/down; the left dock grows that way, the others shrink.
      step: (px) => resize(size() + (d === 'left' ? px : -px)),
      done: () => this.dispatchEvent(new CustomEvent('resize', { detail: { widths: this.widths, height: this.height } })),
    });
  }

  // ------------------------------------------------------------ tabs and dragging
  #makeTab(p) {
    const b = document.createElement('button');
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-controls', `panel-${p}`);
    b.dataset.panel = p;
    b.draggable = true;
    b.textContent = TITLES[p][0];
    b.title = `${TITLES[p][1]}. Drag to move it.`;
    b.addEventListener('click', () => this.show(p));
    b.addEventListener('dragstart', (e) => {
      this.#dragging = p;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(DRAG_TYPE, p);
      b.classList.add('dragging');
      // Changing the page inside dragstart can cancel the drag in Chromium: wait a tick.
      setTimeout(() => this.#dragging && document.body.classList.add('dragging-tab'));
    });
    b.addEventListener('dragend', () => this.#endDrag());
    return b;
  }

  #endDrag() {
    if (this.#dragging) this.tab[this.#dragging].classList.remove('dragging');
    this.#dragging = null;
    document.body.classList.remove('dragging-tab');
    this.#mark(null);
  }

  /** Where a tab dropped at this event would go: {dock, index, el, before?} or null. */
  #target(e) {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return null;
    const zone = t.closest('.drop-zone');
    if (zone) return { dock: zone.dataset.dock, index: Infinity, el: zone };
    const dockEl = t.closest('.dock');
    if (!dockEl) return null;
    const dock = dockEl.id.replace('dock-', '');
    if (!t.closest('.dock-tabs')) return { dock, index: Infinity, el: dockEl };
    const tabs = this.state[dock].tabs.filter((p) => !this.tab[p].hidden);
    let i = tabs.findIndex((p) => {
      const r = this.tab[p].getBoundingClientRect();
      return e.clientX < r.left + r.width / 2;
    });
    if (i < 0) i = tabs.length;
    // Index among all the dock's tabs (hidden ones included), as move() counts them.
    const index = i < tabs.length ? this.state[dock].tabs.indexOf(tabs[i]) : this.state[dock].tabs.length;
    if (i < tabs.length) return { dock, index, el: this.tab[tabs[i]], cls: 'drop-before' };
    if (tabs.length) return { dock, index, el: this.tab[tabs.at(-1)], cls: 'drop-after' };
    return { dock, index, el: dockEl, cls: 'drop-target' };
  }

  #mark(target) {
    for (const el of document.querySelectorAll('.drop-before, .drop-after, .drop-target, .drop-zone.over')) {
      el.classList.remove('drop-before', 'drop-after', 'drop-target', 'over');
    }
    if (!target) return;
    target.el.classList.add(target.cls ?? (target.el.classList.contains('drop-zone') ? 'over' : 'drop-target'));
  }

  #wireDrop() {
    document.addEventListener('dragover', (e) => {
      if (!this.#dragging) return;
      const target = this.#target(e);
      this.#mark(target);
      if (!target) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    });
    document.addEventListener('drop', (e) => {
      if (!this.#dragging) return;
      const target = this.#target(e);
      const panel = this.#dragging;
      this.#endDrag();
      if (!target) return;
      e.preventDefault();
      this.#set(model.move(this.state, panel, target.dock, target.index));
    });
  }
}
