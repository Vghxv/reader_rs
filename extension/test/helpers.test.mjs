import test from 'node:test';
import assert from 'node:assert/strict';
import { destPage, destPoint, explicitDest } from '../src/pdf_dest.js';
import { isPdfPath, toFileUrl } from '../src/shared.js';
import { parsePage } from '../src/page_nav.js';
import { clamp, collapseWs } from '../src/util.js';

const ref = { num: 12, gen: 0 };
const fakeDoc = {
  getDestination: async (name) => (name === 'sec2' ? [ref, { name: 'FitH' }, 500] : null),
  getPageIndex: async (r) => (r === ref ? 4 : 0),
};

test('named and explicit destinations resolve to a page', async () => {
  const d = await explicitDest(fakeDoc, 'sec2');
  assert.deepEqual(d, [ref, { name: 'FitH' }, 500]);
  assert.equal(await destPage(fakeDoc, d), 5);
  assert.equal(await destPage(fakeDoc, [2, { name: 'Fit' }]), 3); // page index instead of a ref
  assert.equal(await destPage(fakeDoc, ['bogus']), null);
  assert.equal(await explicitDest(fakeDoc, 'missing'), null);
  assert.equal(await destPage({ ...fakeDoc, cachedPageNumber: () => 9 }, d), 9);
});

test('destination spot: only the coordinates each kind fixes', () => {
  assert.deepEqual(destPoint([ref, { name: 'XYZ' }, 72, 700, null]), { x: 72, y: 700 });
  assert.deepEqual(destPoint([ref, { name: 'XYZ' }, null, 700, 0]), { x: null, y: 700 });
  assert.deepEqual(destPoint([ref, { name: 'FitBH' }, 300]), { x: null, y: 300 });
  assert.deepEqual(destPoint([ref, { name: 'FitV' }, 40]), { x: 40, y: null });
  assert.deepEqual(destPoint([ref, { name: 'FitR' }, 10, 20, 30, 40]), { x: 10, y: 40 });
  assert.deepEqual(destPoint([ref, { name: 'Fit' }]), { x: null, y: null });
  assert.deepEqual(destPoint(null), { x: null, y: null });
});

test('typed paths become file URLs', () => {
  assert.equal(toFileUrl(' "/home/me/My Paper.pdf" '), 'file:///home/me/My%20Paper.pdf');
  assert.equal(toFileUrl('file:///a/b.pdf'), 'file:///a/b.pdf');
  assert.equal(toFileUrl('~/b.pdf'), null);
  assert.equal(toFileUrl('b.pdf'), null);
  assert.ok(isPdfPath('/a/B.PDF'));
  assert.ok(!isPdfPath('/a/b.pdf.notes.json'));
});

test('page box accepts labels or numbers', () => {
  const labels = ['i', 'ii', 'iii', '1', '2'];
  assert.equal(parsePage('II', labels, 5), 2);
  assert.equal(parsePage('1', labels, 5), 4); // the label wins over the page number
  assert.equal(parsePage('5', labels, 5), 5);
  assert.equal(parsePage('99', null, 5), 5);
  assert.equal(parsePage('0', null, 5), 1);
  assert.equal(parsePage('  ', null, 5), null);
  assert.equal(parsePage('x', null, 5), null);
});

test('small helpers', () => {
  assert.equal(clamp(5, 0, 1), 1);
  assert.equal(clamp(-5, 0, 1), 0);
  assert.equal(collapseWs('  a\n\tb  c '), 'a b c');
});
