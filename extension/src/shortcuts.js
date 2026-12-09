// Viewer keyboard shortcuts (the help sheet in viewer.html lists them). They only apply outside
// text fields; keys typed inside a note are handled by the note editor and the views.
//
// Each handler returns true when it used the key, which stops the browser's own action.

const TYPING = 'textarea, input, [contenteditable="true"]';
/** Zoom factor of one Ctrl +/− (or toolbar button) press. */
export const ZOOM_STEP = 1.15;

/**
 * @param {object} act  the viewer's actions:
 *   zoomBy(factor), fit(), history(dir: -1|1), editEdge('first'|'last') → used?,
 *   escape(), toggleHelp(), note() → used?, highlight() → used?, color(index 0–3), ask(),
 *   togglePanel(panel), focusPage(), toggleTheme(), deleteActive() → used?, toggleDocument(),
 *   toggleMargin(), toggleNotes(), jump(dir: -1|1), editActive() → used?, rsvp()
 */
export function installShortcuts(act) {
  const withCtrl = {
    '=': () => (act.zoomBy(ZOOM_STEP), true),
    '+': () => (act.zoomBy(ZOOM_STEP), true),
    '-': () => (act.zoomBy(1 / ZOOM_STEP), true),
    0: () => (act.fit(), true),
    z: (e) => (act.history(e.shiftKey ? 1 : -1), true),
    y: () => (act.history(1), true),
    home: (e) => !e.shiftKey && act.editEdge('first'),
    end: (e) => !e.shiftKey && act.editEdge('last'),
  };
  const plain = {
    escape: () => act.escape(),
    '?': () => (act.toggleHelp(), true),
    n: () => act.note(),
    h: () => act.highlight(),
    a: () => (act.ask(), true),
    r: () => (act.rsvp(), true),
    b: () => (act.togglePanel('bookmarks'), true),
    g: () => (act.togglePanel('groups'), true),
    f: () => (act.fit(), true),
    p: () => (act.focusPage(), true),
    t: () => act.toggleTheme(),
    u: () => act.history(-1),
    d: () => act.deleteActive(),
    delete: () => act.deleteActive(),
    backspace: () => act.deleteActive(),
    v: () => (act.toggleDocument(), true),
    m: () => (act.toggleMargin(), true),
    '\\': () => act.toggleNotes(),
    j: () => act.jump(1),
    k: () => act.jump(-1),
    enter: () => act.editActive(),
  };

  document.addEventListener('keydown', (e) => {
    if (e.target.closest?.(TYPING)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    let used;
    if (ctrl) used = withCtrl[key]?.(e);
    else if (!e.altKey) used = /^[1-4]$/.test(key) ? act.color(Number(key) - 1) : plain[key]?.(e);
    if (used === true) e.preventDefault();
  });

  // Ctrl+R is redo here, not reload: in a text field it redoes typing, elsewhere a note change.
  document.addEventListener(
    'keydown',
    (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'r') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.target.closest?.('textarea, input')) document.execCommand('redo');
      else act.history(1);
    },
    true,
  );
}
