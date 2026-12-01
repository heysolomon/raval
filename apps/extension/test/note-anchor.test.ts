// Unit tests for attaching notes to elements. Run: pnpm --filter @raval/extension test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickAnchor, attach, follow, type AnchorCandidate } from '../src/content/modes/note-anchor.ts';

const VIEW = { width: 1440, height: 900 };
const c = (tag: string, width: number, height: number, raval = false): AnchorCandidate => ({ tag, width, height, raval });

test('a note is attached to the topmost real element under it', () => {
  const stack = [c('SPAN', 120, 20), c('P', 600, 48), c('MAIN', 1200, 3000), c('BODY', 1440, 3000), c('HTML', 1440, 3000)];
  assert.equal(pickAnchor(stack, VIEW), 0);
});

test('Raval’s own UI under the pointer is skipped', () => {
  const stack = [c('DIV', 300, 200, true), c('BUTTON', 80, 32), c('BODY', 1440, 900)];
  assert.equal(pickAnchor(stack, VIEW), 1);
});

test('the page, and anything covering most of the screen, is not a thing to attach to', () => {
  // A note written on the empty part of a full-height section stays where it was put.
  const stack = [c('SECTION', 1440, 900), c('BODY', 1440, 900), c('HTML', 1440, 900)];
  assert.equal(pickAnchor(stack, VIEW), -1);
});

test('a big card is fine; it is the page-sized wrappers that are skipped', () => {
  const stack = [c('DIV', 1200, 700), c('ARTICLE', 900, 400), c('BODY', 1440, 900)];
  // 1200 × 700 is 65% of the viewport: too big. The article (28%) is the one.
  assert.equal(pickAnchor(stack, VIEW), 1);
});

test('empty boxes are skipped', () => {
  assert.equal(pickAnchor([c('DIV', 0, 0), c('P', 300, 40)], VIEW), 1);
});

test('an attached note keeps its offset when its element moves', () => {
  const el = {};
  const anchor = attach(el, 520, 340, 500, 300); // 20 right of, 40 below the corner
  assert.deepEqual([anchor.dx, anchor.dy], [20, 40]);
  // The element moves 120px down (a banner opened above it) and 30px left (a resize).
  assert.deepEqual(follow(anchor, 470, 420), { x: 490, y: 460 });
  assert.equal(anchor.el, el);
});

test('a note above-left of its element keeps a negative offset', () => {
  const anchor = attach('el', 90, 80, 100, 100);
  assert.deepEqual(follow(anchor, 300, 300), { x: 290, y: 280 });
});
