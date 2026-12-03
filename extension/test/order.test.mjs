import test from 'node:test';
import assert from 'node:assert/strict';
import { sortKey, sortNotes, loosePosAfter, firstAtOrAfter } from '../src/order.js';

const hl = (id, page, top, created = '2026-01-01') => ({
  id, created, anchors: [{ page, rects: [[0.1, top + 0.01, 0.5, top + 0.03], [0.1, top, 0.3, top + 0.02]] }],
});
const loose = (id, page, y, created = '2026-01-02') => ({ id, created, anchors: [], pos: { page, y } });

test('sort key uses the top of the first anchor, or pos for loose blocks', () => {
  assert.deepEqual(sortKey(hl('a', 3, 0.4)), [3, 0.4]);
  assert.deepEqual(sortKey(loose('l', 2, 0.7)), [2, 0.7]);
});

test('reading order mixes loose blocks in place (same as Rust)', () => {
  const notes = [hl('c', 2, 0.1), loose('l', 1, 0.2), hl('b', 1, 0.3), hl('a', 1, 0.1)];
  assert.deepEqual(sortNotes(notes).map((n) => n.id), ['a', 'l', 'b', 'c']);
});

test('ties are broken by creation time, then id', () => {
  const notes = [loose('y', 1, 0.5, '2026-02-01'), loose('x', 1, 0.5, '2026-02-01'), loose('w', 1, 0.5, '2026-01-01')];
  assert.deepEqual(sortNotes(notes).map((n) => n.id), ['w', 'x', 'y']);
});

test('loose position between two notes on the same page is the midpoint', () => {
  const s = sortNotes([hl('a', 1, 0.2), hl('b', 1, 0.6)]);
  assert.deepEqual(loosePosAfter(s, 0), { page: 1, y: 0.4 });
  const all = sortNotes([...s, { ...loose('n', 1, 0.4), created: '2099' }]);
  assert.deepEqual(all.map((n) => n.id), ['a', 'n', 'b']);
});

test('loose position after the last note on a page stays on that page, below it', () => {
  const s = sortNotes([hl('a', 1, 0.5), hl('b', 2, 0.1)]);
  const p = loosePosAfter(s, 0);
  assert.equal(p.page, 1);
  assert.ok(p.y > 0.5 && p.y <= 1);
  const tail = loosePosAfter(s, 1);
  assert.equal(tail.page, 2);
  assert.ok(tail.y > 0.1);
  const nearBottom = loosePosAfter(sortNotes([hl('z', 4, 0.999)]), 0);
  assert.ok(nearBottom.y <= 1 && nearBottom.y > 0.999);
});

test('loose position before the first note, and with no notes', () => {
  const s = sortNotes([hl('a', 3, 0.5)]);
  const p = loosePosAfter(s, -1);
  assert.equal(p.page, 3);
  assert.ok(p.y < 0.5 && p.y >= 0);
  assert.deepEqual(loosePosAfter([], -1, { page: 7, y: 0.25 }), { page: 7, y: 0.25 });
});

test('firstAtOrAfter binary search', () => {
  const s = sortNotes([hl('a', 1, 0.2), hl('b', 1, 0.6), hl('c', 3, 0.1)]);
  assert.equal(firstAtOrAfter(s, [1, 0]), 0);
  assert.equal(firstAtOrAfter(s, [1, 0.3]), 1);
  assert.equal(firstAtOrAfter(s, [2, 0]), 2);
  assert.equal(firstAtOrAfter(s, [9, 0]), 3);
});
