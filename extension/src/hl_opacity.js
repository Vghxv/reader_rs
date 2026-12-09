// How strongly highlights are drawn, for all colours at once. Stored as a multiplier of the
// theme's normal opacity (localStorage 'hlStrength', applied before first paint by
// theme_boot.js), so one setting suits both light and dark pages. The slider shows the actual
// opacity for the current theme.
import { clamp } from './util.js';

const KEY = 'hlStrength';
const MIN = 5; // %
const MAX = 100; // %

export function strength() {
  const v = parseFloat(localStorage.getItem(KEY));
  return Number.isFinite(v) && v > 0 ? v : 1;
}

export function setStrength(v, remember = true) {
  const root = document.documentElement;
  if (Math.abs(v - 1) < 0.005) {
    root.style.removeProperty('--hl-strength');
    if (remember) localStorage.removeItem(KEY);
  } else {
    root.style.setProperty('--hl-strength', String(v));
    if (remember) localStorage.setItem(KEY, String(v));
  }
  dispatchEvent(new CustomEvent('hl-strength'));
}

/** The theme's normal opacity (0–1). */
function baseAlpha() {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hl-alpha')) || 0.5;
}

/** A labelled slider row; keeps itself in sync with the theme and other tabs. */
export function opacityControl() {
  const row = document.createElement('div');
  row.className = 'hl-opacity';
  row.innerHTML = `
    <label for="hlOpacity">Highlight opacity</label>
    <input id="hlOpacity" type="range" min="${MIN}" max="${MAX}" step="1">
    <output for="hlOpacity"></output>
    <button type="button" title="Back to the normal opacity">Reset</button>`;
  const input = row.querySelector('input');
  const out = row.querySelector('output');
  const reset = row.querySelector('button');

  const paint = () => {
    const pct = Math.round(Math.min(1, baseAlpha() * strength()) * 100);
    input.value = String(pct);
    out.textContent = `${pct}%`;
    reset.hidden = Math.abs(strength() - 1) < 0.005;
  };
  const setPct = (pct) => {
    input.value = String(pct);
    setStrength(pct / 100 / baseAlpha());
    out.textContent = `${pct}%`;
    reset.hidden = Math.abs(strength() - 1) < 0.005;
  };
  input.addEventListener('input', () => setPct(Number(input.value)));
  // Mouse wheel over the row: up = stronger, down = lighter. One wheel notch is 2%; a touchpad's
  // small deltas add up to the same.
  let acc = 0;
  row.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey) return; // leave pinch/zoom alone
      e.preventDefault();
      const d = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 40 : e.deltaY;
      let steps;
      if (Math.abs(d) >= 40) {
        // a mouse wheel: one event per notch (53, 100 or 120px depending on the system)
        steps = Math.sign(d) * Math.max(1, Math.round(Math.abs(d) / 120));
        acc = 0;
      } else {
        // a touchpad: many small deltas, every 100px is one step
        acc += d;
        steps = Math.trunc(acc / 100);
        if (!steps) return;
        acc -= steps * 100;
      }
      const pct = clamp(Number(input.value) - steps * 2, MIN, MAX);
      if (pct !== Number(input.value)) setPct(pct);
    },
    { passive: false },
  );
  reset.addEventListener('click', () => {
    setStrength(1);
    paint();
  });
  // the shown number depends on the theme's normal opacity
  new MutationObserver(paint).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    setStrength(strength(), false);
    paint();
  });
  paint();
  return row;
}
