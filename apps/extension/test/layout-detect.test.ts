// Unit tests for layout detection. Run: pnpm --filter @raval/extension test
// Each test builds a page from measurements with a known answer and checks what is found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  onUnit, onScale, offScale, detectSpacing, detectRhythm, cssGrid, detectContainer, inferColumns, gridFit, detectColumns, detectLayout,
  type Sample, type Page,
} from '../src/content/layout/detect.ts';

const PAGE: Page = { width: 1440, height: 3000 };

/** A sample with nothing set but its box; `extra` overrides any field. */
function box(x: number, y: number, w: number, h: number, extra: Partial<Sample> = {}): Sample {
  return {
    x, y, w, h, display: 'block', margin: [0, 0, 0, 0], padding: [0, 0, 0, 0], rowGap: 0, columnGap: 0,
    autoX: false, parent: -1, hint: 0, ...extra,
  };
}

/** Elements whose paddings are the given values, one value per side. */
function padded(values: number[]): Sample[] {
  const out: Sample[] = [];
  for (let i = 0; i < values.length; i += 4) {
    const [t = 0, r = 0, b = 0, l = 0] = values.slice(i, i + 4);
    out.push(box(0, i * 10, 100, 40, { padding: [t, r, b, l] }));
  }
  return out;
}

const repeat = (values: number[], times: number): number[] => Array.from({ length: times }, () => values).flat();

// ─── Units ───────────────────────────────────────────────────────────────────

test('onUnit allows sub-pixel rounding but not a different value', () => {
  assert.equal(onUnit(16, 8), true);
  assert.equal(onUnit(15.8, 8), true);
  // Half a pixel is a different value, not rounding.
  assert.equal(onUnit(15.5, 4), false);
  assert.equal(onUnit(23.95, 4), true);
  assert.equal(onUnit(14, 8), false);
  assert.equal(onUnit(10, 4), false);
});

// ─── Spacing scale ───────────────────────────────────────────────────────────

test('an 8px scale is found as 8, not the 4 it also fits', () => {
  const s = detectSpacing(padded(repeat([8, 16, 24, 32, 48, 8, 16, 64], 8)));
  assert.equal(s.base, 8);
  assert.equal(s.confidence, 'high');
  assert.equal(s.coverage, 1);
  assert.deepEqual(s.steps.map((c) => c.px).sort((a, b) => a - b), [8, 16, 24, 32, 48, 64]);
  assert.equal(s.off.length, 0);
});

test('a 4px scale that uses 12 and 20 is 4', () => {
  const s = detectSpacing(padded(repeat([4, 12, 20, 8, 16, 4, 12, 28], 8)));
  assert.equal(s.base, 4);
  assert.equal(s.confidence, 'high');
});

test('a 5px scale is found', () => {
  const s = detectSpacing(padded(repeat([10, 15, 20, 30, 5, 25, 10, 40], 8)));
  assert.equal(s.base, 5);
});

test('a few odd values are reported as off the scale without breaking it', () => {
  const s = detectSpacing(padded([...repeat([8, 16, 24, 32], 20), 13, 13, 7]));
  assert.equal(s.base, 8);
  assert.ok(s.coverage > 0.95 && s.coverage < 1);
  assert.deepEqual(s.off.map((c) => c.px), [13, 7]);
  assert.equal(s.off[0]!.count, 2);
});

test('spacing with no system is reported as none', () => {
  const s = detectSpacing(padded(repeat([7, 13, 9, 20, 17, 11, 3, 31], 6)));
  assert.equal(s.base, 0);
  assert.equal(s.confidence, 'none');
  // It still says which unit came closest, and how close: 20 is the only value on any unit, and
  // of the units it fits (4, 5, 10) the biggest is named.
  assert.equal(s.closest, 10);
  assert.ok(Math.abs(s.coverage - 1 / 8) < 1e-9);
  // With nothing on any unit, no unit is named.
  assert.equal(detectSpacing(padded(repeat([7, 13, 9, 17, 11, 3, 31, 23], 6))).closest, 0);
  assert.ok(s.off.length > 0);
});

test('too little spacing to judge is none', () => {
  const s = detectSpacing(padded([8, 16, 8, 16]));
  assert.equal(s.confidence, 'none');
});

test('auto margins and big layout values are not spacing', () => {
  const samples = padded(repeat([8, 16, 24, 32], 12));
  // A centred wrapper: 237px either side is leftover space, not a spacing value.
  samples.push(box(237, 0, 966, 400, { margin: [0, 237, 0, 237], autoX: true }));
  samples.push(box(0, 0, 1440, 900, { padding: [320, 0, 320, 0] }));
  const s = detectSpacing(samples);
  assert.equal(s.base, 8);
  assert.equal(s.coverage, 1);
});

test('flex and grid gaps count as spacing; gaps on other elements do not', () => {
  const samples = padded(repeat([8, 16], 10));
  samples.push(...Array.from({ length: 10 }, () => box(0, 0, 100, 40, { display: 'flex', rowGap: 13, columnGap: 13 })));
  samples.push(...Array.from({ length: 10 }, () => box(0, 0, 100, 40, { display: 'block', rowGap: 7, columnGap: 7 })));
  const s = detectSpacing(samples);
  assert.ok(s.off.some((c) => c.px === 13));
  assert.ok(!s.off.some((c) => c.px === 7));
});

test('offScale names each off value once, with what it is', () => {
  const s = box(0, 0, 100, 40, { display: 'flex', margin: [13, 0, 13, 0], padding: [8, 6, 8, 6], rowGap: 10, columnGap: 10 });
  assert.deepEqual(offScale(s, 8), [{ kind: 'margin', px: 13 }, { kind: 'padding', px: 6 }, { kind: 'gap', px: 10 }]);
  assert.deepEqual(offScale(s, 0), []);
  // Auto margins are not spacing, so they are never off the scale.
  assert.deepEqual(offScale(box(0, 0, 100, 40, { margin: [0, 237, 0, 237], autoX: true }), 8), []);
});

test('half steps count on 4px and 8px scales below 16px, and only there', () => {
  assert.equal(onScale(6, 4), true);
  assert.equal(onScale(14, 4), true);
  assert.equal(onScale(18, 4), false);
  assert.equal(onScale(12, 8), true);
  assert.equal(onScale(20, 8), false);
  // A 6px scale has no half-step convention: 9 is off it.
  assert.equal(onScale(9, 6), false);
});

test('a Tailwind-style scale with 2, 6, 10 and 14 is a 4px scale with half steps', () => {
  const s = detectSpacing(padded(repeat([4, 6, 8, 2, 12, 16, 10, 24, 32, 14, 6, 8], 6)));
  assert.equal(s.base, 4);
  assert.equal(s.halfSteps, true);
  assert.equal(s.coverage, 1);
});

test('an 8pt scale whose small values use 4 and 12 is an 8px scale with half steps', () => {
  const s = detectSpacing(padded(repeat([8, 16, 24, 32, 4, 12, 48, 16], 8)));
  assert.equal(s.base, 8);
  assert.equal(s.halfSteps, true);
});

test('1 and 2px nudges are left out, however many there are', () => {
  const s = detectSpacing(padded([...repeat([1, 2, 1, 2], 40), ...repeat([8, 16, 24, 32], 12)]));
  assert.equal(s.base, 8);
  assert.equal(s.total, 48);
});

// ─── Vertical rhythm ─────────────────────────────────────────────────────────

/** Paragraphs with these line heights, and these vertical paddings. */
function textPage(lineHeights: number[], vertical: number[]): Sample[] {
  const out = lineHeights.map((lh, i) => box(0, i * 50, 600, lh * 2, { text: { lineHeight: lh, fontSize: lh / 1.5, chars: 120 } }));
  for (const v of vertical) out.push(box(0, 0, 600, 100, { padding: [v, 0, v, 0] }));
  return out;
}

test('line heights and spacing on 8 make an 8px rhythm', () => {
  const r = detectRhythm(textPage(repeat([24, 32, 24, 40], 3), repeat([8, 16, 24, 32, 48], 3)));
  assert.equal(r.unit, 8);
  assert.equal(r.confidence, 'high');
  assert.equal(r.body, 24);
});

test('line heights of 20 and 28 make a 4px rhythm, not 8', () => {
  const r = detectRhythm(textPage(repeat([20, 28, 20, 24], 3), repeat([4, 8, 12, 16, 20], 3)));
  assert.equal(r.unit, 4);
});

test('normal line height means no rhythm', () => {
  const r = detectRhythm(textPage(repeat([NaN, NaN, NaN, 24], 3), repeat([8, 16, 24], 4)));
  assert.equal(r.unit, 0);
  assert.equal(r.confidence, 'none');
});

test('line heights on a grid but spacing off it is not a rhythm', () => {
  const r = detectRhythm(textPage(repeat([24, 32], 6), repeat([7, 13, 9, 22, 18], 3)));
  assert.equal(r.unit, 0);
});

test('a paragraph outweighs a label when finding the body line height', () => {
  // Eight short labels at 16px, and one long paragraph at 28px.
  const samples: Sample[] = Array.from({ length: 8 }, (_, i) => box(0, i * 30, 80, 16, { text: { lineHeight: 16, fontSize: 12, chars: 9 } }));
  samples.push(box(0, 300, 600, 300, { text: { lineHeight: 28, fontSize: 18, chars: 2000 } }));
  assert.equal(detectRhythm(samples).body, 28);
});

// ─── Columns: CSS Grid ───────────────────────────────────────────────────────

test('a CSS grid is read exactly', () => {
  const tracks = Array.from({ length: 12 }, () => 78);
  const g = cssGrid([box(120, 200, 1200, 800, { display: 'grid', columnGap: 24, grid: { tracks, left: 120, width: 1200 } })], PAGE);
  assert.ok(g);
  assert.equal(g.source, 'css-grid');
  assert.equal(g.count, 12);
  assert.equal(g.gutter, 24);
  assert.equal(g.column, 78);
  assert.equal(g.left, 120);
  assert.equal(g.width, 1200);
  assert.deepEqual(g.tracks, []);
  assert.equal(g.confidence, 'high');
});

test('a small grid of icons is not the page grid', () => {
  const small = box(0, 0, 200, 40, { display: 'grid', grid: { tracks: [40, 40, 40, 40], left: 0, width: 200 } });
  assert.equal(cssGrid([small], PAGE), null);
});

test('the wide grid that divides the page most finely wins', () => {
  const two = box(0, 0, 1400, 400, { display: 'grid', columnGap: 32, grid: { tracks: [684, 684], left: 20, width: 1400 } });
  const four = box(120, 600, 1200, 400, { display: 'grid', columnGap: 32, grid: { tracks: [276, 276, 276, 276], left: 120, width: 1200 } });
  assert.equal(cssGrid([two, four], PAGE)?.count, 4);
});

test('a grid wider than the page (a scrolling strip) is not the page grid', () => {
  const strip = box(0, 0, 5000, 200, { display: 'grid', grid: { tracks: Array.from({ length: 16 }, () => 300), left: 0, width: 5000 } });
  assert.equal(cssGrid([strip], PAGE), null);
});

test('a pattern of many thin tracks is not the page grid', () => {
  const pattern = box(0, 0, 1440, 900, { display: 'grid', grid: { tracks: Array.from({ length: 30 }, () => 40), left: 0, width: 1400 } });
  // 24 tracks across 750px: 31px each, too thin to be columns content sits on.
  const thin = box(0, 0, 750, 900, { display: 'grid', grid: { tracks: Array.from({ length: 24 }, () => 30), left: 0, width: 750 } });
  assert.equal(cssGrid([pattern, thin], PAGE), null);
});

test('a grid of tiles inside one section is not the page grid (tailwindcss.com)', () => {
  // Measured on tailwindcss.com at 1440: a 1360px container with 4-column feature grids (310px,
  // 40px gaps), and further down an 18-column, 787px block of tiles inside one section.
  const samples: Sample[] = [box(40, 0, 1360, 3000, { autoX: true }), box(40, 3100, 1360, 3000, { autoX: true })];
  samples.push(box(40, 1500, 1360, 600, { display: 'grid', columnGap: 40, grid: { tracks: [310, 310, 310, 310], left: 40, width: 1360 } }));
  samples.push(box(629, 4800, 787, 600, { display: 'grid', columnGap: 6, grid: { tracks: Array.from({ length: 18 }, () => 38.1), left: 629, width: 787 } }));
  const g = detectColumns(samples, PAGE);
  assert.equal(g?.count, 4);
  assert.equal(g?.gutter, 40);
});

test('unequal tracks are kept, so a sidebar layout reads as one', () => {
  const g = cssGrid([box(0, 0, 1200, 800, { display: 'grid', columnGap: 24, grid: { tracks: [240, 936], left: 0, width: 1200 } })], PAGE);
  assert.deepEqual(g?.tracks, [240, 936]);
});

// ─── Columns: container ──────────────────────────────────────────────────────

test('a centred max-width wrapper is the container', () => {
  const samples = [
    box(0, 0, 1440, 80),
    box(120, 100, 1200, 600, { autoX: true }),
    box(120, 800, 1200, 600, { autoX: true }),
  ];
  assert.deepEqual(detectContainer(samples, PAGE), { left: 120, width: 1200 });
});

test('the wrapper’s padding is inside the container edges', () => {
  const samples = [box(100, 0, 1240, 600, { autoX: true, padding: [0, 20, 0, 20] }), box(100, 700, 1240, 600, { autoX: true, padding: [0, 20, 0, 20] })];
  assert.deepEqual(detectContainer(samples, PAGE), { left: 120, width: 1200 });
});

// ─── Columns: inferred ───────────────────────────────────────────────────────

/** A 12-column grid in a 1200px container at x=120 with 24px gutters: columns are 78px. */
const COL = 78;
const GUT = 24;
const span = (n: number): number => n * COL + (n - 1) * GUT;
const at = (i: number): number => 120 + i * (COL + GUT);

/** A row of boxes with the given column spans, all children of `parent`. */
function row(y: number, spans: number[], parent: number): Sample[] {
  let i = 0;
  return spans.map((n) => {
    const b = box(at(i), y, span(n), 200, { parent });
    i += n;
    return b;
  });
}

function twelveColumnPage(): Sample[] {
  const samples: Sample[] = [box(120, 0, 1200, 2400, { autoX: true }), box(120, 2500, 1200, 400, { autoX: true })];
  // Spans of 4, 6, 3 and 9, 8 and 4: only a 12-column grid has all of their edges.
  samples.push(...row(0, [4, 4, 4], 0), ...row(300, [6, 6], 0), ...row(600, [3, 9], 0), ...row(900, [8, 4], 0), ...row(1200, [3, 3, 3, 3], 0));
  return samples;
}

test('mixed spans are explained by a 12-column grid, with its gutter', () => {
  const g = inferColumns(twelveColumnPage(), PAGE);
  assert.ok(g);
  assert.equal(g.source, 'inferred');
  assert.equal(g.count, 12);
  assert.equal(g.gutter, 24);
  assert.equal(g.column, 78);
  assert.equal(g.left, 120);
  assert.equal(g.width, 1200);
  assert.equal(g.confidence, 'high');
});

test('a plain three-column layout is 3 columns, not the 6 or 12 that also fit', () => {
  const samples: Sample[] = [box(120, 0, 1200, 2000, { autoX: true }), box(120, 2100, 1200, 300, { autoX: true })];
  const third = (1200 - 2 * 32) / 3;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) samples.push(box(120 + c * (third + 32), r * 300, third, 260, { parent: 0 }));
  const g = inferColumns(samples, PAGE);
  assert.equal(g?.count, 3);
  assert.equal(g?.gutter, 32);
});

test('Bootstrap-style columns (padded, in a row pulled out by the padding) sit on the grid by their content', () => {
  // A 1320px container with 12px padding: content 1296 at x=72. Rows pull out 12px each side;
  // columns are a share of the row and padded 12px, so their content boxes have 24px gutters.
  const samples: Sample[] = [box(60, 0, 1320, 2000, { autoX: true, padding: [0, 12, 0, 12] }), box(60, 2100, 1320, 300, { autoX: true, padding: [0, 12, 0, 12] })];
  const rowW = 1320;
  const addRow = (y: number, spans: number[]): void => {
    const rowIndex = samples.length;
    samples.push(box(60, y, rowW, 200, { display: 'flex', margin: [0, -12, 0, -12], parent: 0 }));
    let x = 60;
    for (const n of spans) {
      const w = (rowW / 12) * n;
      samples.push(box(x, y, w, 200, { padding: [0, 12, 0, 12], parent: rowIndex, hint: 12 }));
      x += w;
    }
  };
  addRow(0, [4, 4, 4]); addRow(300, [6, 6]); addRow(600, [3, 9]); addRow(900, [8, 4]); addRow(1200, [3, 3, 3, 3]);
  const g = inferColumns(samples, PAGE);
  assert.equal(g?.count, 12);
  assert.equal(g?.gutter, 24);
  assert.equal(g?.left, 72);
  assert.equal(g?.width, 1296);
});

test('a finer grid does not win on a couple of lucky edges (Bootstrap’s album page)', () => {
  // Measured on getbootstrap.com's album example: three rows of three cards (16px gutters) in a
  // 1296px container, plus the hero's two centred buttons. It is a 3-column layout; a 24-column
  // grid also has every card edge and happens to catch one edge of each button.
  const samples: Sample[] = [box(72, 0, 1296, 2000, { autoX: true }), box(72, 2100, 1296, 300, { autoX: true })];
  for (let r = 0; r < 3; r++) for (const [l, rr] of [[0, 421], [437, 859], [875, 1296]]) samples.push(box(72 + l!, 400 + r * 300, rr! - l!, 260, { parent: 0 }));
  samples.push(box(72 + 491, 200, 157, 38, { parent: 1 }), box(72 + 652, 200, 153, 38, { parent: 1 }));
  const g = inferColumns(samples, PAGE);
  assert.equal(g?.count, 3);
  assert.equal(g?.gutter, 16);
});

test('boxes placed at random are not mistaken for a grid', () => {
  let seed = 7;
  const rand = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const samples: Sample[] = [box(120, 0, 1200, 3000, { autoX: true }), box(120, 3100, 1200, 300, { autoX: true })];
  for (let r = 0; r < 10; r++) {
    let x = 120;
    while (x < 1200) {
      const w = 90 + rand() * 250;
      if (x + w > 1320) break;
      samples.push(box(x, r * 250, w, 200, { parent: 0 }));
      x += w + 5 + rand() * 40;
    }
  }
  assert.equal(inferColumns(samples, PAGE), null);
});

test('one row of two halves is not enough to call a grid', () => {
  const samples = [box(120, 0, 1200, 600, { autoX: true }), box(120, 700, 1200, 600, { autoX: true }), ...row(0, [6, 6], 0)];
  assert.equal(inferColumns(samples, PAGE), null);
});

test('gridFit is 1 for edges on the grid and low for edges off it', () => {
  const on = [{ left: 0, right: span(4), weight: 1 }, { left: at(4) - 120, right: at(4) - 120 + span(8), weight: 1 }];
  assert.equal(gridFit(on, 1200, 12, 24), 1);
  const off = [{ left: 37, right: 391, weight: 1 }, { left: 503, right: 911, weight: 1 }];
  assert.ok(gridFit(off, 1200, 12, 24) < 0.3);
});

test('a CSS grid is preferred to an inferred one', () => {
  const samples = twelveColumnPage();
  samples.push(box(120, 3000, 1200, 400, { display: 'grid', columnGap: 32, grid: { tracks: [278, 278, 278, 278].map((t) => t - 2), left: 120, width: 1200 } }));
  assert.equal(detectColumns(samples, PAGE)?.source, 'css-grid');
});

test('detectLayout reports all three', () => {
  const samples = twelveColumnPage();
  // The cards are padded; the wrappers (the first two) are not.
  for (const s of samples.slice(2)) s.padding = [16, 24, 16, 24];
  samples.push(...textPage(repeat([24, 32], 4), repeat([8, 16, 24], 4)));
  const r = detectLayout(samples, PAGE);
  assert.equal(r.columns?.count, 12);
  assert.equal(r.spacing.base, 8);
  assert.equal(r.rhythm.unit, 8);
});
