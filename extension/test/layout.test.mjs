import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutCards } from '../src/layout.js';

const items = (...specs) => specs.map(([id, target, height]) => ({ id, target, height }));
const noOverlap = (its, tops, gap) => {
  for (let i = 1; i < its.length; i++) {
    assert.ok(tops.get(its[i].id) >= tops.get(its[i - 1].id) + its[i - 1].height + gap - 1e-9, `overlap at ${i}`);
  }
};

test('cards sit at their targets when there is room', () => {
  const its = items(['a', 0, 50], ['b', 100, 50], ['c', 300, 50]);
  assert.deepEqual([...layoutCards(its, { gap: 8 }).values()], [0, 100, 300]);
});

test('crowded cards are pushed down without overlapping', () => {
  const its = items(['a', 0, 80], ['b', 20, 80], ['c', 40, 80]);
  const tops = layoutCards(its, { gap: 8 });
  assert.deepEqual([...tops.values()], [0, 88, 176]);
  noOverlap(its, tops, 8);
});

test('focused card is pinned; earlier cards move up, later move down', () => {
  const its = items(['a', 0, 80], ['b', 20, 80], ['c', 40, 80], ['d', 400, 20]);
  const tops = layoutCards(its, { gap: 8, focusedId: 'c' });
  assert.equal(tops.get('c'), 40);
  assert.equal(tops.get('b'), 40 - 8 - 80);
  assert.equal(tops.get('a'), tops.get('b') - 8 - 80);
  assert.equal(tops.get('d'), 400);
  noOverlap(its, tops, 8);
});

test('focus does not disturb cards that were not in the way', () => {
  const its = items(['a', 0, 20], ['b', 500, 50], ['c', 520, 50]);
  const tops = layoutCards(its, { gap: 8, focusedId: 'c' });
  assert.equal(tops.get('a'), 0);
  assert.equal(tops.get('c'), 520);
  assert.equal(tops.get('b'), 520 - 8 - 50);
});

test('unknown focused id behaves like no focus', () => {
  const its = items(['a', 0, 80], ['b', 20, 80]);
  assert.deepEqual(layoutCards(its, { focusedId: 'zzz', gap: 8 }), layoutCards(its, { gap: 8 }));
});
