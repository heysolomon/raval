// Unit tests for the WCAG checks. Run: pnpm --filter @raval/extension test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  over, luminance, contrastRatio, isLargeText, judgeContrast, formatRatio, spacedEnough, judgeTarget,
  type RGBA, type Box,
} from '../src/content/a11y/rules.ts';

const BLACK: RGBA = [0, 0, 0, 1];
const WHITE: RGBA = [255, 255, 255, 1];
const close = (a: number, b: number, eps = 0.01): boolean => Math.abs(a - b) <= eps;

// ─── Contrast ────────────────────────────────────────────────────────────────

test('luminance of black and white are 0 and 1', () => {
  assert.equal(luminance(BLACK), 0);
  assert.ok(close(luminance(WHITE), 1, 1e-9));
});

test('black on white is 21:1, and the order does not matter', () => {
  assert.ok(close(contrastRatio(BLACK, WHITE), 21));
  assert.ok(close(contrastRatio(WHITE, BLACK), 21));
  assert.equal(contrastRatio(WHITE, WHITE), 1);
});

test('known pairs match WebAIM’s checker', () => {
  // #767676 on white is the classic just-passing grey: 4.54:1.
  assert.ok(close(contrastRatio([118, 118, 118, 1], WHITE), 4.54));
  // #777777 on white: 4.48:1, which fails AA.
  assert.ok(close(contrastRatio([119, 119, 119, 1], WHITE), 4.48));
  // #FF4500 (Raval's accent) on white: 3.44:1.
  assert.ok(close(contrastRatio([255, 69, 0, 1], WHITE), 3.44));
});

test('a semi-transparent colour is blended over what is under it', () => {
  assert.deepEqual(over([0, 0, 0, 0.5], WHITE), [127.5, 127.5, 127.5, 1]);
  assert.deepEqual(over([10, 20, 30, 1], WHITE), [10, 20, 30, 1]);
});

test('large text is 24px, or 18.66px when bold', () => {
  assert.equal(isLargeText(24, 400), true);
  assert.equal(isLargeText(23.9, 400), false);
  assert.equal(isLargeText(18.66, 700), true);
  assert.equal(isLargeText(18.66, 600), false);
  assert.equal(isLargeText(18, 700), false);
});

test('4.49:1 fails AA for body text; nothing is rounded up', () => {
  const r = judgeContrast([119, 119, 119, 1], WHITE, 16, 400);
  assert.equal(r.aa, false);
  assert.equal(r.needAA, 4.5);
  assert.equal(formatRatio(r.ratio), '4.47:1');
});

test('the same grey passes AA as large text, and AAA needs 4.5 there', () => {
  const r = judgeContrast([119, 119, 119, 1], WHITE, 24, 400);
  assert.equal(r.large, true);
  assert.equal(r.aa, true);
  assert.equal(r.aaa, false);
  assert.equal(r.needAAA, 4.5);
});

test('half-transparent black text on white is judged as the grey it shows', () => {
  const r = judgeContrast([0, 0, 0, 0.5], WHITE, 16, 400);
  assert.ok(close(r.ratio, contrastRatio([127.5, 127.5, 127.5, 1], WHITE)));
  assert.equal(r.aa, false);
});

test('formatRatio rounds down', () => {
  assert.equal(formatRatio(4.4999), '4.49:1');
  assert.equal(formatRatio(21), '21.00:1');
  assert.equal(formatRatio(7.0001), '7.00:1');
});

// ─── Target size ─────────────────────────────────────────────────────────────

const b = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });

test('24×24 passes AA and fails AAA; 44×44 passes both', () => {
  assert.deepEqual(judgeTarget(b(0, 0, 24, 24), [], false), { width: 24, height: 24, aa: true, aaa: false, aaBy: 'size' });
  const big = judgeTarget(b(0, 0, 44, 44), [], false);
  assert.equal(big.aa && big.aaa, true);
});

test('a fraction of a pixel short still counts as the size it renders at', () => {
  assert.equal(judgeTarget(b(0, 0, 23.6, 24), [], false).aaBy, 'size');
});

test('a 16px icon button alone passes AA by spacing, not size', () => {
  const r = judgeTarget(b(100, 100, 16, 16), [], false);
  assert.equal(r.aa, true);
  assert.equal(r.aaBy, 'spacing');
  assert.equal(r.aaa, false);
});

test('two 16px buttons 4px apart fail AA: their 24px circles overlap', () => {
  const a = b(100, 100, 16, 16);
  const c = b(120, 100, 16, 16); // centres 20px apart
  assert.equal(spacedEnough(a, [c]), false);
  assert.equal(judgeTarget(a, [c], false).aa, false);
});

test('two 16px buttons with centres 24px apart pass AA', () => {
  assert.equal(spacedEnough(b(100, 100, 16, 16), [b(124, 100, 16, 16)]), true);
});

test('a small target right next to a big one fails if its circle reaches the big one', () => {
  const icon = b(100, 100, 16, 16); // centre 108,108; circle radius 12 reaches x=120
  assert.equal(spacedEnough(icon, [b(118, 90, 60, 40)]), false);
  assert.equal(spacedEnough(icon, [b(121, 90, 60, 40)]), true);
});

test('a link inside a sentence is exempt from both', () => {
  const r = judgeTarget(b(0, 0, 40, 18), [b(42, 0, 30, 18)], true);
  assert.deepEqual([r.aa, r.aaa, r.aaBy], [true, true, 'inline']);
});
