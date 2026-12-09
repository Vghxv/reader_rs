import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampWpm, dehyphenate, pageText, tokenize, delays, pivotIndex, sentenceBounds, seekSentence,
  WPM_MIN, WPM_MAX, WPM_DEFAULT,
} from '../src/rsvp_text.js';

test('speed is clamped to 360–900 in steps of 30', () => {
  assert.equal(WPM_DEFAULT, 450);
  assert.equal(clampWpm(100), WPM_MIN);
  assert.equal(clampWpm(5000), WPM_MAX);
  assert.equal(clampWpm(455), 450);
  assert.equal(clampWpm(NaN), 450);
});

test('words split by a hyphen at a line break are joined again', () => {
  assert.equal(dehyphenate('compre-\nhension'), 'comprehension');
  assert.equal(dehyphenate('compre- hension of'), 'comprehension of');
  assert.equal(dehyphenate('soft­hyphen'), 'softhyphen');
});

test('real hyphens survive', () => {
  assert.equal(dehyphenate('a well-known fact'), 'a well-known fact');
  assert.equal(dehyphenate('Smith-\nJones'), 'Smith-\nJones');
  assert.equal(dehyphenate('pre- and post-war'), 'pre- and post-war');
  assert.equal(dehyphenate('a - b'), 'a - b');
});

const item = (str, y, hasEOL = true) => ({ str, hasEOL, transform: [1, 0, 0, 1, 72, y], height: 10 });

test('page text: lines joined, a big gap starts a paragraph', () => {
  const content = {
    items: [
      item('First line of the', 700), item('paragraph ends.', 688),
      { type: 'beginMarkedContent' },
      item('Second', 660, false), item(' paragraph.', 660), item('', 0),
      item('More of it.', 648),
    ],
  };
  assert.equal(pageText(content), 'First line of the\nparagraph ends.\n\nSecond paragraph.\nMore of it.');
  assert.equal(pageText({ items: [] }), '');
  assert.equal(pageText({ items: [item('   ', 700)] }), '');
});

test('tokens: pauses at punctuation and paragraph ends, longer for long words', () => {
  const t = tokenize('Hello, world. Extraordinarily long\n\nNext para');
  assert.deepEqual(t.map((x) => x.word), ['Hello,', 'world.', 'Extraordinarily', 'long', 'Next', 'para']);
  assert.deepEqual(t.map((x) => x.weight), [1.5, 2.2, 1.6, 2.5, 1, 2.5]);
  assert.deepEqual(t.map((x) => x.sentenceStart), [true, false, true, false, true, false]);
  assert.deepEqual(t.map((x) => x.paraEnd), [false, false, false, true, false, true]);
  assert.equal(tokenize('He said "stop." Then').at(-1).sentenceStart, true);
  assert.deepEqual(tokenize('  \n '), []);
});

test('delays average out to the chosen speed', () => {
  const t = tokenize('One, two three. Four five six seven eight nine ten.');
  for (const wpm of [360, 450, 900]) {
    const sum = delays(t, wpm).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - (t.length * 60000) / wpm) < 1e-6);
  }
  const d = delays(t, 450);
  assert.ok(d[0] > d[1], 'a comma holds the word longer');
});

test('pivot letter by word length, skipping leading punctuation', () => {
  assert.equal(pivotIndex('a'), 0);
  assert.equal(pivotIndex('word'), 1);
  assert.equal(pivotIndex('reading'), 2);
  assert.equal(pivotIndex('perception'), 3);
  assert.equal(pivotIndex('incomprehensibly'), 4);
  assert.equal(pivotIndex('"word,"'), 2);
  assert.equal(pivotIndex('—'), 0);
});

test('sentence bounds and seeking', () => {
  const t = tokenize('A b c. D e f g. H i.');
  assert.deepEqual(sentenceBounds(t, 4), [3, 7]);
  assert.deepEqual(sentenceBounds(t, 0), [0, 3]);
  assert.equal(seekSentence(t, 1, 1), 3);
  assert.equal(seekSentence(t, 8, 1), 8, 'no next sentence: stay');
  assert.equal(seekSentence(t, 5, -1), 3, 'well into a sentence: back to its start');
  assert.equal(seekSentence(t, 3, -1), 0, 'at its start: the sentence before');
  assert.equal(seekSentence(t, 1, -1), 0);
});
