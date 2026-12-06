// Small UI pieces: banners, edge markers, the toast, and draggable splitters.

const banners = new Map();

/**
 * Shows (or replaces) a banner under the toolbar.
 * @param {string} key   one banner per key
 * @param {string} text
 * @param {{label: string, run: () => any, primary?: boolean}[]} actions
 * @param {'info'|'warn'|'error'} kind
 */
export function showBanner(key, text, actions = [], kind = 'info') {
  hideBanner(key);
  const host = document.getElementById('banners');
  const el = document.createElement('div');
  el.className = `banner ${kind}`;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  const p = document.createElement('p');
  p.textContent = text;
  el.append(p);
  for (const a of actions) {
    const b = document.createElement('button');
    b.textContent = a.label;
    if (a.primary) b.className = 'primary';
    b.addEventListener('click', async () => {
      const keep = await a.run();
      if (keep !== true) hideBanner(key);
    });
    el.append(b);
  }
  const x = document.createElement('button');
  x.className = 'dismiss';
  x.setAttribute('aria-label', 'Dismiss');
  x.textContent = '×';
  x.addEventListener('click', () => hideBanner(key));
  el.append(x);
  host.append(el);
  banners.set(key, el);
}

export function hideBanner(key) {
  banners.get(key)?.remove();
  banners.delete(key);
}

/** A chip pinned to the top or bottom edge of a pane, pointing at something off-screen. */
export class EdgeMarker {
  constructor(parent) {
    this.el = document.createElement('button');
    this.el.className = 'edge-marker';
    this.el.hidden = true;
    this.el.addEventListener('mousedown', (e) => e.preventDefault()); // keep editor focus
    this.el.addEventListener('click', () => this.onClick?.());
    parent.append(this.el);
  }

  show(direction, text, color, onClick) {
    this.el.hidden = false;
    this.el.dataset.dir = direction;
    this.el.dataset.color = color || '';
    this.el.textContent = `${direction === 'up' ? '↑' : '↓'} ${text}`;
    this.onClick = onClick;
  }

  hide() {
    this.el.hidden = true;
    this.onClick = null;
  }
}

const TOAST_MS = 2200;
let toastTimer = 0;

export function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), TOAST_MS);
}

const SPLITTER_STEP = 24; // px per arrow key press

/**
 * Makes a vertical splitter draggable with the pointer and movable with ←/→.
 * @param {HTMLElement} el
 * @param {{drag: (clientX: number) => void, step: (px: number) => void, done: () => void}} on
 *   drag: pointer moved to clientX; step: arrow key, +px is rightwards; done: a resize finished
 */
export function wireSplitter(el, { drag, step, done }) {
  let dragging = false;
  el.addEventListener('pointerdown', (e) => {
    dragging = true;
    el.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing');
  });
  el.addEventListener('pointermove', (e) => {
    if (dragging) drag(e.clientX);
  });
  el.addEventListener('pointerup', () => {
    dragging = false;
    document.body.classList.remove('resizing');
    done();
  });
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    step(e.key === 'ArrowRight' ? SPLITTER_STEP : -SPLITTER_STEP);
    done();
  });
}
