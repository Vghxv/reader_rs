// Small UI pieces: banners and edge markers.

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

export function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), 2200);
}
