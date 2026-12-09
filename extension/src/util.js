// Small helpers used all over the viewer. Nothing here touches the DOM when imported, so the
// pure ones can be tested under Node.

export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

/** Runs of whitespace (including line breaks) → one space, trimmed. */
export function collapseWs(s) {
  return s.replace(/\s+/g, ' ').trim();
}

export function reducedMotion() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** `behavior` for scrollTo / scrollIntoView: smooth unless the reader asked for less motion. */
export function scrollBehavior() {
  return reducedMotion() ? 'auto' : 'smooth';
}

/** Event listeners added while something is shown, all removed together when it goes away. */
export class Listeners {
  #offs = [];

  on(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    this.#offs.push(() => target.removeEventListener(type, fn, opts));
  }

  /** For PDF.js's EventBus, which has on/off instead of addEventListener. */
  onBus(bus, name, fn) {
    bus.on(name, fn);
    this.#offs.push(() => bus.off(name, fn));
  }

  clear() {
    for (const off of this.#offs) off();
    this.#offs = [];
  }
}
