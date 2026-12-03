import test from 'node:test';
import assert from 'node:assert/strict';
import { extractMath, PH } from '../src/math.js';

test('inline and display math become placeholders', () => {
  const { text, math } = extractMath('Euler: $e^{i\\pi}+1=0$ and\n$$\\int_0^1 x\\,dx$$');
  // display math is pulled out first, so it is placeholder 0
  assert.equal(text, `Euler: ${PH(1)} and\n${PH(0)}`);
  assert.deepEqual(math, [
    { tex: '\\int_0^1 x\\,dx', display: true },
    { tex: 'e^{i\\pi}+1=0', display: false },
  ]);
});

test('bracket delimiters', () => {
  const { text, math } = extractMath('a \\(x^2\\) b \\[y\\]');
  assert.equal(math.length, 2);
  assert.ok(!text.includes('\\('));
});

test('prices are not math', () => {
  const src = 'costs $5 and $10 today';
  assert.deepEqual(extractMath(src), { text: src, math: [] });
});

test('escaped dollars are literal', () => {
  assert.deepEqual(extractMath('a \\$ sign'), { text: 'a $ sign', math: [] });
});

test('code spans and fenced blocks are left alone', () => {
  const src = 'use `$x$` here\n```\n$$not math$$\n```\nbut $y$ is';
  const { text, math } = extractMath(src);
  assert.equal(math.length, 1);
  assert.equal(math[0].tex, 'y');
  assert.ok(text.startsWith('use `$x$` here\n```\n$$not math$$\n```\nbut '));
});

test('dollar followed by space does not open math', () => {
  assert.equal(extractMath('$ not $ math').math.length, 0);
});
