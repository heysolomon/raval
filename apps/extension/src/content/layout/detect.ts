/**
 * Layout detection: works out the system a page was built on from what it renders.
 *
 *   Columns  the grid the content sits on. Read exactly from CSS Grid when the page uses it;
 *            otherwise inferred by fitting column grids to where content blocks start and end.
 *   Spacing  the unit margins, paddings and gaps are multiples of (a 4px or 8px scale), and
 *            which values are off it.
 *   Rhythm   whether line heights and vertical spacing share one unit (a baseline grid).
 *
 * Everything here is pure: it takes measurements (`Sample`s, gathered from the page by
 * collect.ts) and returns findings, so it can be tested without a browser. Each finding says
 * how sure it is; anything weak comes back as not found rather than as a guess.
 */

/** One visible element, in page coordinates (CSS px from the top-left of the document). */
export interface Sample {
  x: number; y: number; w: number; h: number;
  /** The computed `display`. */
  display: string;
  /** Top, right, bottom, left. */
  margin: [number, number, number, number];
  padding: [number, number, number, number];
  rowGap: number;
  columnGap: number;
  /** Centred by auto margins: its left and right margins are leftover space, not spacing. */
  autoX: boolean;
  /** For a CSS grid container: its column tracks (px) and where its content box starts and how wide it is. */
  grid?: { tracks: number[]; left: number; width: number };
  /** For an element that holds text itself. `lineHeight` is NaN when it is `normal`. */
  text?: { lineHeight: number; fontSize: number; chars: number };
  /** Index of the parent sample, or -1. */
  parent: number;
  /** A column count its class names state (Bootstrap's `col-*` means 12), or 0. */
  hint: number;
}

export interface Page { width: number; height: number }

export type Confidence = 'high' | 'medium' | 'none';

export interface Count { px: number; count: number }

export interface ColumnGrid {
  /** `css-grid`: read from the page's CSS. `inferred`: fitted to where its blocks sit. */
  source: 'css-grid' | 'inferred';
  count: number;
  /** The gap between columns. */
  gutter: number;
  /** One column's width (the average, when the tracks differ). */
  column: number;
  /** Where the grid starts and how wide it is, in page px. */
  left: number;
  width: number;
  /** The tracks when they are not all one width (a sidebar and content), else empty. */
  tracks: number[];
  confidence: Confidence;
  /** Share of block edges that land on the grid (inferred grids only; 1 for CSS grid). */
  fit: number;
}

export interface SpacingScale {
  /** The unit most spacing is a multiple of, or 0 when there is none. */
  base: number;
  /** Share of spacing values that are multiples of `base` (or of `closest`, when there is no base). */
  coverage: number;
  /** The unit that covers the most, even when it is not enough to call a scale. */
  closest: number;
  /** Some small values are half steps of the base (a 4px scale's 2, 6, 10, 14). */
  halfSteps: boolean;
  /** How many spacing values were looked at. */
  total: number;
  /** The values used, on the scale, most common first. */
  steps: Count[];
  /** Values off the scale, most common first. */
  off: Count[];
  confidence: Confidence;
}

export interface Rhythm {
  /** The unit line heights and vertical spacing share, or 0 when there is none. */
  unit: number;
  /** Share of text (by amount) whose line height is a multiple of `unit`. */
  lineHeights: number;
  /** Share of vertical spacing that is a multiple of `unit`. */
  spacing: number;
  /** The line height most text uses. */
  body: number;
  confidence: Confidence;
}

export interface LayoutReport {
  /** Where the content sits: a centred max-width wrapper, or the most common wide edges. */
  container: { left: number; width: number } | null;
  columns: ColumnGrid | null;
  spacing: SpacingScale;
  rhythm: Rhythm;
}

// ─── Shared ────────────────────────────────────────────────────────────────────

/** Within 0.3px of a multiple of `unit`: sub-pixel rounding is not a different value, but 15.5 is not 16. */
export function onUnit(value: number, unit: number): boolean {
  const steps = value / unit;
  return Math.abs(steps - Math.round(steps)) * unit <= 0.3;
}

/** Below this, 4px and 8px scales also use half steps (2, 6, 10, 14; or 4 and 12), as Tailwind and 8pt systems do. */
const HALF_STEP_BELOW = 16;

/** On the scale: a multiple of `base`, or a half step of a 4px or 8px scale for small values. */
export function onScale(value: number, base: number): boolean {
  if (onUnit(value, base)) return true;
  return (base === 4 || base === 8) && value < HALF_STEP_BELOW && onUnit(value, base / 2);
}

/** Rounds to a tenth of a pixel, so 7.9999 and 8 count as one value. */
const tidy = (v: number): number => Math.round(v * 10) / 10;

function tally(values: number[]): Count[] {
  const map = new Map<number, number>();
  for (const v of values) map.set(tidy(v), (map.get(tidy(v)) ?? 0) + 1);
  return [...map].map(([px, count]) => ({ px, count })).sort((a, b) => b.count - a.count || a.px - b.px);
}

// ─── Spacing scale ─────────────────────────────────────────────────────────────

/** The units a spacing scale is usually built on. 2 and 3 are left out: they fit almost anything. */
const SPACING_UNITS = [16, 12, 10, 8, 6, 5, 4];
/** Bigger values are layout (centring, hero padding), not the spacing scale. */
const MAX_SPACING = 160;
/** 1 and 2px are nudges (around an icon, inside a table cell), not spacing; on a busy page they outnumber everything. */
const MIN_SPACING = 3;

/** Every margin, padding and gap that is spacing, in px. */
export function spacingValues(samples: Sample[]): number[] {
  const out: number[] = [];
  const add = (v: number): void => { if (v >= MIN_SPACING - 0.3 && v <= MAX_SPACING) out.push(v); };
  for (const s of samples) {
    const [mt, mr, mb, ml] = s.margin;
    add(mt); add(mb);
    if (!s.autoX) { add(mr); add(ml); }
    for (const p of s.padding) add(p);
    const container = /flex|grid/.test(s.display);
    if (container) { add(s.rowGap); if (s.columnGap !== s.rowGap) add(s.columnGap); }
  }
  return out;
}

export interface OffValue { kind: 'margin' | 'padding' | 'gap'; px: number }

/** The spacing on one element that is not a multiple of `base`, one entry per distinct value and kind. */
export function offScale(s: Sample, base: number): OffValue[] {
  if (!base) return [];
  const out: OffValue[] = [];
  const add = (kind: OffValue['kind'], v: number): void => {
    if (v >= MIN_SPACING - 0.3 && v <= MAX_SPACING && !onScale(v, base) && !out.some((o) => o.kind === kind && o.px === tidy(v))) out.push({ kind, px: tidy(v) });
  };
  const [mt, mr, mb, ml] = s.margin;
  add('margin', mt); add('margin', mb);
  if (!s.autoX) { add('margin', mr); add('margin', ml); }
  for (const p of s.padding) add('padding', p);
  if (/flex|grid/.test(s.display)) { add('gap', s.rowGap); add('gap', s.columnGap); }
  return out;
}

export function detectSpacing(samples: Sample[]): SpacingScale {
  const values = spacingValues(samples);
  const total = values.length;
  const coverage = (unit: number): number => (total ? values.filter((v) => onScale(v, unit)).length / total : 0);
  const covers = SPACING_UNITS.map((unit) => ({ unit, cover: coverage(unit) }));
  const best = Math.max(...covers.map((c) => c.cover));
  // The biggest unit among those that cover the most; none at all when nothing is on any unit.
  const closest = best > 0 ? covers.find((c) => c.cover === best)?.unit ?? 0 : 0;
  // The biggest unit that explains about as much as the best one does: an 8px scale also fits 4px,
  // and calling it 8 says more.
  const pick = covers.find((c) => c.cover >= best - 0.05 && c.cover >= 0.75);
  const base = pick?.unit ?? 0;
  const cover = pick?.cover ?? best;
  const counts = tally(values);
  const steps = base ? counts.filter((c) => onScale(c.px, base)) : [];
  const off = base ? counts.filter((c) => !onScale(c.px, base)) : counts;
  const halfSteps = steps.some((c) => !onUnit(c.px, base));
  // A scale needs a few different values to be a scale at all.
  const confidence: Confidence = !base || total < 12 || steps.length < 3 ? 'none'
    : cover >= 0.9 && total >= 40 ? 'high'
    : 'medium';
  const none = confidence === 'none';
  return { base: none ? 0 : base, coverage: none ? best : cover, closest, halfSteps: !none && halfSteps, total, steps, off, confidence };
}

// ─── Vertical rhythm ───────────────────────────────────────────────────────────

const RHYTHM_UNITS = [12, 8, 6, 4];

export function detectRhythm(samples: Sample[]): Rhythm {
  // Line heights, weighted by how much text uses them (a paragraph counts for more than a label).
  const lines: { lh: number; weight: number }[] = [];
  for (const s of samples) {
    if (!s.text) continue;
    lines.push({ lh: s.text.lineHeight, weight: Math.min(s.text.chars, 400) });
  }
  const vertical: number[] = [];
  const add = (v: number): void => { if (v > 0.5 && v <= MAX_SPACING) vertical.push(v); };
  for (const s of samples) {
    add(s.margin[0]); add(s.margin[2]); add(s.padding[0]); add(s.padding[2]);
    if (/flex|grid/.test(s.display)) add(s.rowGap);
  }
  const textWeight = lines.reduce((sum, l) => sum + l.weight, 0);
  // `normal` line height depends on the font and is never on a grid.
  const lineCover = (unit: number): number => (textWeight
    ? lines.filter((l) => Number.isFinite(l.lh) && onUnit(l.lh, unit)).reduce((sum, l) => sum + l.weight, 0) / textWeight
    : 0);
  const spaceCover = (unit: number): number => (vertical.length ? vertical.filter((v) => onUnit(v, unit)).length / vertical.length : 0);

  const byWeight = new Map<number, number>();
  for (const l of lines) if (Number.isFinite(l.lh)) byWeight.set(tidy(l.lh), (byWeight.get(tidy(l.lh)) ?? 0) + l.weight);
  const body = [...byWeight].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;

  const enough = lines.length >= 5 && textWeight >= 200 && vertical.length >= 10;
  for (const unit of RHYTHM_UNITS) {
    const lh = lineCover(unit);
    const sp = spaceCover(unit);
    if (enough && lh >= 0.85 && sp >= 0.8) {
      return { unit, lineHeights: lh, spacing: sp, body, confidence: lh >= 0.95 && sp >= 0.9 ? 'high' : 'medium' };
    }
  }
  return { unit: 0, lineHeights: lineCover(4), spacing: spaceCover(4), body, confidence: 'none' };
}

// ─── Columns ───────────────────────────────────────────────────────────────────

/**
 * The page's grid when it is CSS Grid: the widest grid with the most columns. It must span most of
 * the content container (when one is known): a grid of tiles inside one section is a component.
 */
export function cssGrid(samples: Sample[], page: Page, container: { left: number; width: number } | null = null): ColumnGrid | null {
  const minWidth = Math.max(page.width * 0.5, container ? container.width * 0.8 : 0);
  let best: { s: Sample; score: number } | null = null;
  for (const s of samples) {
    const g = s.grid;
    // Wider than the page is a scrolling strip; more than 24 tracks, or tracks under 32px, a pattern.
    if (!g || g.tracks.length < 2 || g.tracks.length > 24 || g.width < minWidth || g.width > page.width * 1.02) continue;
    if (g.width / g.tracks.length < 32) continue;
    // A grid of icons or a form row is not the page's grid: only count wide ones, and among
    // them the one that divides the page most finely.
    const score = g.tracks.length * (g.width / page.width);
    if (!best || score > best.score + 1e-6) best = { s, score };
  }
  if (!best) return null;
  const g = best.s.grid!;
  const n = g.tracks.length;
  const equal = Math.max(...g.tracks) - Math.min(...g.tracks) <= 1;
  return {
    source: 'css-grid', count: n, gutter: tidy(best.s.columnGap), column: tidy(g.tracks.reduce((a, b) => a + b, 0) / n),
    left: tidy(g.left), width: tidy(g.width), tracks: equal ? [] : g.tracks.map(tidy), confidence: 'high', fit: 1,
  };
}

/**
 * The content container: where most wide content starts and ends. Elements centred with auto
 * margins (a max-width wrapper) are the strongest sign; failing those, the most common edges.
 */
export function detectContainer(samples: Sample[], page: Page): { left: number; width: number } | null {
  const votes = new Map<string, number>();
  const vote = (left: number, right: number, weight: number): void => {
    const key = `${Math.round(left)}:${Math.round(right)}`;
    votes.set(key, (votes.get(key) ?? 0) + weight);
  };
  for (const s of samples) {
    if (s.h < 16) continue;
    const left = s.x + s.padding[3];
    const right = s.x + s.w - s.padding[1];
    const width = right - left;
    if (width < page.width * 0.35) continue;
    // Votes count by height: one tall wrapper says more than a stack of short rows that happen to
    // share its edges, and a wrapper centred with auto margins says the most.
    const weight = Math.min(s.h, 2000) / 100;
    if (s.autoX && s.w < page.width - 1) vote(left, right, weight * 3);
    else if (width < page.width - 1) vote(left, right, weight);
    // A full-width section's padding often is the page margin.
    else if (s.padding[3] > 0 && Math.abs(s.padding[3] - s.padding[1]) <= 1) vote(left, right, weight);
  }
  const top = [...votes].sort((a, b) => b[1] - a[1])[0];
  if (!top || top[1] < 4) return null;
  const [l, r] = top[0].split(':').map(Number);
  return { left: l!, width: r! - l! };
}

interface Block { left: number; right: number; weight: number }

/** Boxes inside the container that sit beside another box: the evidence a grid leaves behind. */
function blocksIn(samples: Sample[], container: { left: number; width: number }): { blocks: Block[]; gutters: number[] } {
  const { left: L, width: W } = container;
  // Where a box's content sits on the grid. Usually its border box; but a Bootstrap-style column
  // is padded by half the gutter inside a row pulled out by the same amount, so its content box is.
  const edges = (s: Sample): { l: number; r: number } => {
    const [, pr, , pl] = s.padding;
    const row = s.parent >= 0 ? samples[s.parent] : undefined;
    const gutterPadded = pl > 0 && Math.abs(pl - pr) <= 1 && row !== undefined && Math.abs(row.margin[3] + pl) <= 1 && Math.abs(row.margin[1] + pr) <= 1;
    return gutterPadded ? { l: s.x + pl, r: s.x + s.w - pr } : { l: s.x, r: s.x + s.w };
  };
  const inside = (s: Sample): boolean => {
    const { l, r } = edges(s);
    return l >= L - 1.5 && r <= L + W + 1.5 && r - l >= W * 0.06 && r - l <= W * 0.98 && s.h >= 16 && !/^inline$|^contents$/.test(s.display);
  };
  const children = new Map<number, Sample[]>();
  for (const s of samples) {
    if (!inside(s)) continue;
    const list = children.get(s.parent) ?? [];
    list.push(s);
    children.set(s.parent, list);
  }
  const blocks: Block[] = [];
  const gutters: number[] = [];
  const seen = new Map<string, number>();
  for (const siblings of children.values()) {
    for (const s of siblings) {
      // Beside a sibling: they share at least half of the shorter one's height.
      const besides = siblings.filter((o) => o !== s && Math.min(s.y + s.h, o.y + o.h) - Math.max(s.y, o.y) >= Math.min(s.h, o.h) * 0.5);
      if (besides.length === 0) continue;
      const e = edges(s);
      for (const o of besides) {
        const gap = edges(o).l - e.r;
        if (gap >= 0 && gap <= 80) gutters.push(tidy(gap));
      }
      // The same box repeated (a list of cards) counts a few times, not a hundred.
      const key = `${Math.round(e.l)}:${Math.round(e.r - e.l)}`;
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      if (n <= 3) blocks.push({ left: e.l - L, right: e.r - L, weight: 1 });
    }
  }
  return { blocks, gutters };
}

const COLUMN_COUNTS = [2, 3, 4, 5, 6, 8, 10, 12, 16, 24];
const EDGE_TOLERANCE = 2;

/** How many block edges (weighted) land on a grid of `n` columns and gutter `g` across `width`, out of how many. */
export function gridHits(blocks: Block[], width: number, n: number, g: number): { hit: number; total: number } {
  const col = (width - (n - 1) * g) / n;
  if (col < 16 || col < g) return { hit: 0, total: blocks.length * 2 };
  const near = (v: number, offset: number): boolean => {
    const i = Math.round((v - offset) / (col + g));
    return i >= 0 && i < n && Math.abs(v - offset - i * (col + g)) <= EDGE_TOLERANCE;
  };
  let hit = 0;
  let total = 0;
  for (const b of blocks) {
    hit += ((near(b.left, 0) ? 1 : 0) + (near(b.right, col) ? 1 : 0)) * b.weight;
    total += 2 * b.weight;
  }
  return { hit, total };
}

/** How well a grid of `n` columns and gutter `g` across `width` explains where the blocks start and end, 0 to 1. */
export function gridFit(blocks: Block[], width: number, n: number, g: number): number {
  const { hit, total } = gridHits(blocks, width, n, g);
  return total ? hit / total : 0;
}

/** A column grid fitted to the blocks, for pages laid out with flexbox, floats or positioning. */
export function inferColumns(samples: Sample[], page: Page): ColumnGrid | null {
  const container = detectContainer(samples, page) ?? { left: 0, width: page.width };
  const { blocks, gutters } = blocksIn(samples, container);
  // Different column positions in use: a single row of two halves proves little.
  const lefts = new Set(blocks.map((b) => Math.round(b.left)));
  if (blocks.length < 4 || lefts.size < 3) return null;

  const gutterCounts = tally(gutters).slice(0, 4).map((c) => c.px);
  const candidates = [...new Set([0, ...gutterCounts])];
  const W = container.width;
  let best: { n: number; g: number; fit: number; score: number; hit: number } | null = null;
  for (const n of COLUMN_COUNTS) {
    for (const g of candidates) {
      const { hit, total } = gridHits(blocks, W, n, g);
      const fit = total ? hit / total : 0;
      // What chance alone would score: an edge lands within tolerance of one of the grid's lines.
      const chance = Math.min(1, (n * 2 * EDGE_TOLERANCE + 1) / W);
      const score = (fit - chance) / (1 - chance) + (samples.some((s) => s.hint === n) ? 0.04 : 0);
      // More columns fit more by accident; prefer the fewest that explain the page. A grid that only
      // subdivides the best one so far (24 columns over 3, same gutter) has every line the smaller
      // one has, so it must explain several more edges to win, not one or two lucky ones.
      const refines = best !== null && n % best.n === 0 && Math.abs(g - best.g) < 0.5;
      const enoughMore = !refines || hit - best!.hit >= Math.max(3, total * 0.1);
      if (!best || (score > best.score + 0.03 && enoughMore)) best = { n, g, fit, score, hit };
    }
  }
  if (!best || best.fit < 0.7) return null;
  const col = (W - (best.n - 1) * best.g) / best.n;
  return {
    source: 'inferred', count: best.n, gutter: tidy(best.g), column: tidy(col), left: tidy(container.left), width: tidy(W),
    tracks: [], confidence: best.fit >= 0.85 && blocks.length >= 8 ? 'high' : 'medium', fit: best.fit,
  };
}

export function detectColumns(samples: Sample[], page: Page): ColumnGrid | null {
  return cssGrid(samples, page, detectContainer(samples, page)) ?? inferColumns(samples, page);
}

export function detectLayout(samples: Sample[], page: Page): LayoutReport {
  return { container: detectContainer(samples, page), columns: detectColumns(samples, page), spacing: detectSpacing(samples), rhythm: detectRhythm(samples) };
}
