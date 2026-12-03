import test from 'node:test';
import assert from 'node:assert/strict';
import { extractTags, allTags, inGroup, groupNotes, TAG_PREFIX_RE, groupLabel } from '../src/tags.js';

const hl = (id, page, top, color, body = '') => ({
  id, body, color, created: '2026-01-01', anchors: [{ page, rects: [[0.1, top, 0.5, top + 0.02]] }],
});
const loose = (id, page, y, body = '') => ({ id, body, created: '2026-01-02', anchors: [], pos: { page, y } });

test('tags are #word anywhere in the text, in first-seen order, without duplicates', () => {
  assert.deepEqual(extractTags('Key step #method, see also #Results. And #method again'), ['method', 'Results']);
  assert.deepEqual(extractTags('#start of line\n(#paren) "#quoted"'), ['start', 'paren', 'quoted']);
  assert.deepEqual(extractTags('#ml/rl and #v1.2 and #über'), ['ml/rl', 'v1.2', 'über']);
});

test('headings, numbers, URL fragments, code and math are not tags', () => {
  assert.deepEqual(extractTags('# Heading\nissue #12\nsee page.html#intro'), []);
  assert.deepEqual(extractTags('`#notatag` and\n```\n#nope\n```\n$\\#x$ but #yes'), ['yes']);
});

test('tags group case-insensitively and count notes, not mentions', () => {
  const notes = [hl('a', 1, 0.1, 'yellow', '#Method #method'), hl('b', 1, 0.2, 'green', '#method #data'), loose('l', 1, 0.3)];
  assert.deepEqual(allTags(notes), [
    { key: 'data', label: 'data', count: 1 },
    { key: 'method', label: 'Method', count: 2 },
  ]);
});

test('group membership', () => {
  const a = hl('a', 1, 0.1, 'green', 'x #Data');
  const l = loose('l', 1, 0.3, 'thought');
  assert.ok(inGroup(a, { kind: 'tag', key: 'data' }));
  assert.ok(!inGroup(a, { kind: 'untagged' }));
  assert.ok(inGroup(l, { kind: 'untagged' }));
  assert.ok(inGroup(a, { kind: 'color', key: 'green' }));
  assert.ok(!inGroup(l, { kind: 'color', key: 'yellow' }), 'free-standing thoughts have no colour');
  assert.ok(inGroup(l, { kind: 'loose' }));
  assert.ok(inGroup(a, null));
});

test('grouping for Document view keeps reading order and repeats multi-tag notes', () => {
  const notes = [hl('b', 2, 0.1, 'yellow', '#x #y'), hl('a', 1, 0.1, 'pink', '#y'), loose('l', 1, 0.5, 'plain')];
  const byTag = groupNotes(notes, 'tag').map((g) => [g.group.kind, g.group.key, g.notes.map((n) => n.id)]);
  assert.deepEqual(byTag, [
    ['tag', 'x', ['b']],
    ['tag', 'y', ['a', 'b']],
    ['untagged', undefined, ['l']],
  ]);
  const byColor = groupNotes(notes, 'color').map((g) => [g.group.key ?? g.group.kind, g.notes.map((n) => n.id)]);
  assert.deepEqual(byColor, [['yellow', ['b']], ['pink', ['a']], ['loose', ['l']]]);
});

test('colour groups use their given names', () => {
  assert.equal(groupLabel({ kind: 'color', key: 'yellow' }, { yellow: 'Claims' }), 'Claims');
  assert.equal(groupLabel({ kind: 'color', key: 'blue' }, {}), 'Blue');
  assert.equal(groupLabel({ kind: 'tag', key: 'method', label: 'Method' }), '#Method');
});

test('autocomplete sees a tag being typed before the caret', () => {
  assert.equal('see #met'.match(TAG_PREFIX_RE)?.[1], 'met');
  assert.equal('see #'.match(TAG_PREFIX_RE)?.[1], undefined);
  assert.ok(TAG_PREFIX_RE.test('see #'));
  assert.ok(!TAG_PREFIX_RE.test('page.html#in'));
  assert.ok(!TAG_PREFIX_RE.test('#met done'));
});
