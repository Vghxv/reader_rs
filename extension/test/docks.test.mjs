import test from 'node:test';
import assert from 'node:assert/strict';
import {
  closeDock,
  defaultState,
  fitSizes,
  hide,
  migrate,
  move,
  normalize,
  render,
  show,
  toggle,
  visible,
  MIN_PDF_WIDTH,
  MIN_WIDTH,
} from '../src/dock_model.js';

const vis = (s, sup) => [...visible(s, sup)].sort();

test('default: everything closed, panels in their home docks', () => {
  const s = defaultState();
  assert.deepEqual(vis(s), []);
  assert.deepEqual(s.left.tabs, ['bookmarks', 'groups', 'ai']);
  assert.deepEqual(s.right.tabs, ['document']);
});

test('show opens the dock on that tab; toggle switches to it, then closes the dock', () => {
  let s = show(defaultState(), 'groups');
  assert.deepEqual(vis(s), ['groups']);
  s = toggle(s, 'bookmarks');
  assert.deepEqual(vis(s), ['bookmarks']);
  s = toggle(s, 'bookmarks');
  assert.deepEqual(vis(s), []);
  assert.deepEqual(vis(show(s, 'bookmarks')), ['bookmarks']);
});

test('hiding the only tab closes the dock, and showing it again reopens on it', () => {
  let s = show(defaultState(), 'document');
  s = hide(s, 'document');
  assert.equal(s.right.open, false);
  assert.deepEqual(vis(show(s, 'document')), ['document']);
});

test('hide falls back to the previously active tab', () => {
  let s = show(show(show(defaultState(), 'ai'), 'groups'), 'bookmarks');
  s = hide(s, 'bookmarks');
  assert.deepEqual(vis(s), ['groups']);
  s = hide(s, 'groups');
  assert.deepEqual(vis(s), ['ai']);
});

test('move to another dock shows it there; the emptied dock closes', () => {
  let s = show(defaultState(), 'document');
  s = move(s, 'document', 'bottom');
  assert.deepEqual(s.bottom.tabs, ['document']);
  assert.equal(s.right.open, false);
  assert.deepEqual(s.right.tabs, []);
  assert.deepEqual(vis(s), ['document']);
  s = move(s, 'groups', 'right', 0);
  assert.deepEqual(vis(s), ['document', 'groups']);
});

test('move reorders within a dock', () => {
  let s = move(defaultState(), 'bookmarks', 'left', 3);
  assert.deepEqual(s.left.tabs, ['groups', 'ai', 'bookmarks']);
  s = move(s, 'ai', 'left', 0);
  assert.deepEqual(s.left.tabs, ['ai', 'groups', 'bookmarks']);
  s = move(s, 'groups', 'left', 2); // dropped just after itself: no change
  assert.deepEqual(s.left.tabs, ['ai', 'groups', 'bookmarks']);
});

test('suppressed panels are left out but keep their place', () => {
  let s = move(show(defaultState(), 'document'), 'groups', 'right', 0);
  s = show(s, 'document');
  const sup = new Set(['document']);
  assert.deepEqual(render(s, sup).right, { tabs: ['groups'], active: 'groups', open: true });
  s = move(defaultState(), 'groups', 'bottom');
  s = show(s, 'document');
  assert.equal(render(s, sup).right.open, false);
  assert.deepEqual(vis(s), ['document', 'groups'], 'back once not suppressed');
});

test('closeDock keeps the tabs', () => {
  const s = closeDock(show(defaultState(), 'ai'), 'left');
  assert.deepEqual(vis(s), []);
  assert.deepEqual(vis(show(s, 'ai')), ['ai']);
});

test('normalize repairs bad saved state', () => {
  assert.deepEqual(normalize(null), defaultState());
  const s = normalize({
    left: { tabs: ['groups', 'groups', 'nope'], recent: ['x'], open: true },
    right: { tabs: ['groups', 'ai'], open: true },
    bottom: 'junk',
  });
  assert.deepEqual(s.left, { tabs: ['groups', 'bookmarks'], recent: ['groups', 'bookmarks'], open: true });
  assert.deepEqual(s.right, { tabs: ['ai', 'document'], recent: ['ai', 'document'], open: true });
  assert.deepEqual(s.bottom, { tabs: [], recent: [], open: false });
});

test('migrate turns the old sidebar and Document prefs into docks', () => {
  const p = migrate({ side: { open: true, tab: 'groups' }, sideWidths: { ai: 500 }, view: 'document', docWidth: 600, color: 'x' });
  assert.equal(p.side, undefined);
  assert.equal(p.view, undefined);
  assert.equal(p.color, 'x');
  assert.deepEqual(vis(p.docks), ['document', 'groups']);
  assert.deepEqual(p.panelWidths, { ai: 500, document: 600 });

  const closed = migrate({ side: { open: false, tab: 'ai' }, view: 'margin' });
  assert.deepEqual(vis(closed.docks), []);
  assert.equal(closed.docks.left.recent[0], 'ai');

  assert.deepEqual(migrate({ color: 'y' }), { color: 'y' });
  const fresh = migrate({ docks: { right: { tabs: ['ai'], open: true } } });
  assert.deepEqual(vis(fresh.docks), ['ai']);
});

test('fitSizes keeps the PDF at its minimum width', () => {
  const area = { width: 1000, height: 800 };
  assert.deepEqual(fitSizes(area, { left: 270, right: 300, bottom: 0 }), { left: 270, right: 300, bottom: 0 });
  const f = fitSizes(area, { left: 500, right: 500, bottom: 0 });
  assert.equal(f.left + f.right, 1000 - MIN_PDF_WIDTH);
  const dragged = fitSizes(area, { left: 900, right: 300, bottom: 0 }, 'left');
  assert.deepEqual(dragged, { left: 1000 - MIN_PDF_WIDTH - 300, right: 300, bottom: 0 }, 'the dragged one gives way');
  const tiny = fitSizes({ width: 300, height: 100 }, { left: 50, right: 0, bottom: 999 });
  assert.equal(tiny.left, MIN_WIDTH);
  assert.equal(tiny.bottom, 120);
});
