/**
 * WCAG checks Inspect shows for what is clicked: text contrast (1.4.3 AA, 1.4.6 AAA) and target
 * size (2.5.8 AA, 2.5.5 AAA). Pure, so the rules can be tested without a browser; a11y/read.ts
 * gathers the colours and boxes from the page.
 */

export type RGBA = [number, number, number, number];

/** Paints `top` over an opaque `bottom`, as the browser composites them. */
export function over(top: RGBA, bottom: RGBA): RGBA {
  const a = top[3];
  return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a), 1];
}

/** WCAG relative luminance of an sRGB colour (0–255 channels). */
export function luminance([r, g, b]: RGBA): number {
  const lin = (c: number): number => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** The contrast ratio between two opaque colours, from 1 to 21. */
export function contrastRatio(a: RGBA, b: RGBA): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Large text in WCAG terms: at least 18pt (24px), or 14pt (18.66px) and bold. */
export function isLargeText(fontSizePx: number, fontWeight: number): boolean {
  return fontSizePx >= 24 || (fontSizePx >= 18.66 && fontWeight >= 700);
}

export interface ContrastResult {
  ratio: number;
  large: boolean;
  aa: boolean;
  aaa: boolean;
  /** What AA needs for this text size. */
  needAA: number;
  needAAA: number;
}

/** WCAG compares the exact ratio: 4.49:1 fails 4.5:1, so nothing is rounded up. */
export function judgeContrast(text: RGBA, background: RGBA, fontSizePx: number, fontWeight: number): ContrastResult {
  const ratio = contrastRatio(over(text, background), background);
  const large = isLargeText(fontSizePx, fontWeight);
  const needAA = large ? 3 : 4.5;
  const needAAA = large ? 4.5 : 7;
  return { ratio, large, aa: ratio >= needAA, aaa: ratio >= needAAA, needAA, needAAA };
}

/** A ratio as WCAG tools print it: two decimals, rounded down, so a fail never reads as a pass. */
export function formatRatio(ratio: number): string {
  return `${(Math.floor(ratio * 100) / 100).toFixed(2)}:1`;
}

// ─── Target size ───────────────────────────────────────────────────────────────

export interface Box { x: number; y: number; w: number; h: number }

export const AA_TARGET = 24;
export const AAA_TARGET = 44;

export interface TargetResult {
  width: number;
  height: number;
  /** Meets 2.5.8: 24×24, or exempt by spacing or because it is a link in a sentence. */
  aa: boolean;
  /** Meets 2.5.5: 44×44, or a link in a sentence. */
  aaa: boolean;
  /** Why AA passes when the size alone does not. */
  aaBy: 'size' | 'spacing' | 'inline' | null;
}

function circleHitsBox(cx: number, cy: number, r: number, b: Box): boolean {
  const nx = Math.max(b.x, Math.min(cx, b.x + b.w));
  const ny = Math.max(b.y, Math.min(cy, b.y + b.h));
  return (cx - nx) ** 2 + (cy - ny) ** 2 < r * r;
}

const centre = (b: Box): [number, number] => [b.x + b.w / 2, b.y + b.h / 2];
const small = (b: Box): boolean => b.w < AA_TARGET || b.h < AA_TARGET;

/**
 * 2.5.8's spacing exception: an undersized target passes if a 24px circle centred on it does not
 * intersect another target, nor the 24px circle of another undersized target.
 */
export function spacedEnough(target: Box, others: Box[]): boolean {
  const [cx, cy] = centre(target);
  const r = AA_TARGET / 2;
  for (const o of others) {
    if (small(o)) {
      const [ox, oy] = centre(o);
      if (Math.hypot(cx - ox, cy - oy) < AA_TARGET) return false;
    } else if (circleHitsBox(cx, cy, r, o)) {
      return false;
    }
  }
  return true;
}

/** Judges a target's size. `inline` is a link inside a sentence, which both criteria exempt. */
export function judgeTarget(target: Box, others: Box[], inline: boolean): TargetResult {
  const width = target.w;
  const height = target.h;
  if (inline) return { width, height, aa: true, aaa: true, aaBy: 'inline' };
  // A sub-pixel short of 24 is still 24 on screen: browsers lay boxes out in fractions.
  const big = (min: number): boolean => width >= min - 0.5 && height >= min - 0.5;
  if (big(AA_TARGET)) return { width, height, aa: true, aaa: big(AAA_TARGET), aaBy: 'size' };
  const spaced = spacedEnough(target, others);
  return { width, height, aa: spaced, aaa: false, aaBy: spaced ? 'spacing' : null };
}
