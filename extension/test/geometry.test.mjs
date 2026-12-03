import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeLineRects, toFractions, hitRect } from '../src/geometry.js';

const r = (left, top, right, bottom) => ({ left, top, right, bottom });

test('spans on one line merge into a single bar', () => {
  const out = mergeLineRects([r(10, 100, 50, 112), r(53, 101, 90, 112), r(92, 100, 140, 113)]);
  assert.deepEqual(out, [r(10, 100, 140, 113)]);
});

test('separate lines stay separate and come out top to bottom', () => {
  const out = mergeLineRects([r(10, 130, 80, 142), r(10, 100, 140, 112), r(60, 100, 90, 112)]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], r(10, 100, 140, 112));
  assert.deepEqual(out[1], r(10, 130, 80, 142));
});

test('far-apart runs on the same line (columns) are not merged', () => {
  const out = mergeLineRects([r(10, 100, 100, 112), r(300, 100, 400, 112)]);
  assert.equal(out.length, 2);
});

test('zero-size rects and duplicates are dropped/absorbed', () => {
  const out = mergeLineRects([r(10, 100, 10, 112), r(10, 100, 60, 112), r(20, 100, 40, 112)]);
  assert.deepEqual(out, [r(10, 100, 60, 112)]);
});

test('fractions are clamped and rounded', () => {
  assert.deepEqual(toFractions(r(-5, 50, 150, 100), 100, 200), [0, 0.25, 1, 0.5]);
  assert.deepEqual(toFractions(r(1, 1, 2, 2), 3, 3), [0.33333, 0.33333, 0.66667, 0.66667]);
});

test('hitRect with padding', () => {
  assert.ok(hitRect([0.1, 0.1, 0.2, 0.2], 0.15, 0.15));
  assert.ok(!hitRect([0.1, 0.1, 0.2, 0.2], 0.21, 0.15));
  assert.ok(hitRect([0.1, 0.1, 0.2, 0.2], 0.21, 0.15, 0.02));
});
