// Where the side panels live: three docks around the PDF (left, right, bottom), each with its
// own tabs, like editor groups in VSCode. Pure functions over a small state object, so it can be
// tested under Node; docks.js draws it.
//
// State: { left: {tabs, recent, open}, right: {…}, bottom: {…} }
//   tabs   panels in the order their tabs are shown
//   recent the same panels, most recently shown first; recent[0] is the active tab
//   open   whether the dock is showing (a dock with no tabs is always closed)
//
// `suppressed` (where it's taken) is a set of panels left out for now without forgetting where
// they were: the Document tab while notes are hidden.

export const PANELS = ['bookmarks', 'groups', 'ai', 'document'];
export const DOCKS = ['left', 'right', 'bottom'];
const HOME = { bookmarks: 'left', groups: 'left', ai: 'left', document: 'right' };

export const DEFAULT_WIDTHS = { bookmarks: 270, groups: 270, ai: 460, document: 520 };
export const DEFAULT_HEIGHT = 280;
export const MIN_WIDTH = 200;
export const MIN_HEIGHT = 120;
export const MIN_PDF_WIDTH = 360;
export const MIN_PDF_HEIGHT = 200;

const NONE = new Set();

export function defaultState() {
  return {
    left: { tabs: ['bookmarks', 'groups', 'ai'], recent: ['bookmarks', 'groups', 'ai'], open: false },
    right: { tabs: ['document'], recent: ['document'], open: false },
    bottom: { tabs: [], recent: [], open: false },
  };
}

function copy(state) {
  const out = {};
  for (const d of DOCKS) out[d] = { tabs: [...state[d].tabs], recent: [...state[d].recent], open: state[d].open };
  return out;
}

export function dockOf(state, panel) {
  return DOCKS.find((d) => state[d].tabs.includes(panel)) ?? null;
}

/** What to draw: per dock, the tabs to show, the active one, and whether the dock shows. */
export function render(state, suppressed = NONE) {
  const out = {};
  for (const d of DOCKS) {
    const tabs = state[d].tabs.filter((p) => !suppressed.has(p));
    const active = state[d].recent.find((p) => !suppressed.has(p)) ?? null;
    out[d] = { tabs, active, open: state[d].open && tabs.length > 0 };
  }
  return out;
}

/** The panels on screen right now. */
export function visible(state, suppressed = NONE) {
  const r = render(state, suppressed);
  return new Set(DOCKS.filter((d) => r[d].open).map((d) => r[d].active));
}

/** Opens the panel's dock on its tab. */
export function show(state, panel) {
  const d = dockOf(state, panel);
  if (!d) return state;
  const s = copy(state);
  s[d].recent = [panel, ...s[d].recent.filter((p) => p !== panel)];
  s[d].open = true;
  return s;
}

/** Takes the panel off screen: its dock goes back to the tab shown before it, or closes. */
export function hide(state, panel, suppressed = NONE) {
  if (!visible(state, suppressed).has(panel)) return state;
  const d = dockOf(state, panel);
  const s = copy(state);
  s[d].recent = [...s[d].recent.filter((p) => p !== panel), panel];
  if (!render(s, suppressed)[d].tabs.some((p) => p !== panel)) {
    s[d].open = false;
    s[d].recent = [panel, ...s[d].recent.filter((p) => p !== panel)];
  }
  return s;
}

/** Shows the panel, or closes its dock if it's already showing (B, G). */
export function toggle(state, panel, suppressed = NONE) {
  return visible(state, suppressed).has(panel) ? closeDock(state, dockOf(state, panel)) : show(state, panel);
}

export function closeDock(state, dock) {
  if (!state[dock].open) return state;
  const s = copy(state);
  s[dock].open = false;
  return s;
}

/**
 * Moves the panel's tab to `dock`, before the tab now at `index` (end if past it), and shows it
 * there. A dock left without tabs closes.
 */
export function move(state, panel, dock, index = Infinity) {
  const from = dockOf(state, panel);
  if (!from || !DOCKS.includes(dock)) return state;
  const s = copy(state);
  const old = s[from].tabs.indexOf(panel);
  s[from].tabs.splice(old, 1);
  s[from].recent = s[from].recent.filter((p) => p !== panel);
  if (!s[from].tabs.length) s[from].open = false;
  if (from === dock && index > old) index -= 1;
  const tabs = s[dock].tabs;
  tabs.splice(Math.max(0, Math.min(index, tabs.length)), 0, panel);
  s[dock].recent.unshift(panel);
  s[dock].open = true;
  return s;
}

/** Repairs a saved state: unknown or repeated panels dropped, missing ones back in their home dock. */
export function normalize(saved) {
  if (!saved || typeof saved !== 'object') return defaultState();
  const seen = new Set();
  const s = {};
  for (const d of DOCKS) {
    const src = saved[d] && typeof saved[d] === 'object' ? saved[d] : {};
    const tabs = [];
    for (const p of Array.isArray(src.tabs) ? src.tabs : []) {
      if (!PANELS.includes(p) || seen.has(p)) continue;
      seen.add(p);
      tabs.push(p);
    }
    const recent = (Array.isArray(src.recent) ? src.recent : []).filter((p, i, a) => tabs.includes(p) && a.indexOf(p) === i);
    for (const p of tabs) if (!recent.includes(p)) recent.push(p);
    s[d] = { tabs, recent, open: src.open === true && tabs.length > 0 };
  }
  for (const p of PANELS) {
    if (seen.has(p)) continue;
    s[HOME[p]].tabs.push(p);
    s[HOME[p]].recent.push(p);
  }
  return s;
}

/**
 * Saved preferences → the current shape. Older versions had one left sidebar (`side`,
 * `sideWidths`) and a Document pane on the right (`view`, `docWidth`).
 */
export function migrate(saved) {
  const { side, sideWidths, view, docWidth, ...rest } = saved ?? {};
  if (rest.docks) return { ...rest, docks: normalize(rest.docks) };
  if (side === undefined && view === undefined && sideWidths === undefined && docWidth === undefined) return rest;
  let docks = defaultState();
  if (side?.open && PANELS.includes(side.tab)) docks = show(docks, side.tab);
  else if (PANELS.includes(side?.tab)) docks = closeDock(show(docks, side.tab), 'left');
  if (view === 'document') docks = show(docks, 'document');
  const panelWidths = { ...(rest.panelWidths ?? {}) };
  for (const [p, w] of Object.entries(sideWidths ?? {})) if (PANELS.includes(p) && Number.isFinite(w)) panelWidths[p] = w;
  if (Number.isFinite(docWidth)) panelWidths.document = docWidth;
  return { ...rest, docks, panelWidths };
}

/**
 * Fits the open docks' sizes (0 = closed) into the area beside the PDF, so the PDF keeps its
 * minimum size. `first` is the dock to shrink before the others (the one being dragged).
 * @param {{width: number, height: number}} area  room for the docks and the PDF (splitters taken off)
 * @param {{left: number, right: number, bottom: number}} sizes
 */
export function fitSizes(area, sizes, first = null) {
  const out = { left: 0, right: 0, bottom: 0 };
  for (const d of ['left', 'right']) if (sizes[d] > 0) out[d] = Math.max(MIN_WIDTH, Math.round(sizes[d]));
  if (sizes.bottom > 0) out.bottom = Math.max(MIN_HEIGHT, Math.round(sizes.bottom));
  let over = out.left + out.right - (area.width - MIN_PDF_WIDTH);
  const order = first === 'right' ? ['right', 'left'] : ['left', 'right'];
  if (first !== 'left' && first !== 'right' && out.right > out.left) order.reverse(); // wider gives first
  for (const d of order) {
    if (over <= 0) break;
    if (!out[d]) continue;
    const cut = Math.min(over, out[d] - MIN_WIDTH);
    out[d] -= cut;
    over -= cut;
  }
  if (out.bottom) out.bottom = Math.min(out.bottom, Math.max(MIN_HEIGHT, area.height - MIN_PDF_HEIGHT));
  return out;
}
