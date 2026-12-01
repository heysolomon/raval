/**
 * Reads what the WCAG checks need from the page: the colours a piece of text is really drawn on,
 * and a clickable element's box and its neighbours. The rules themselves are in rules.ts.
 */
import { isRavalElement } from '../utils';
import { judgeContrast, judgeTarget, over, type Box, type ContrastResult, type RGBA, type TargetResult } from './rules';

const WHITE: RGBA = [255, 255, 255, 1];

export function parseColor(css: string): RGBA | null {
  const m = css.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/);
  if (!m) return null;
  let a = m[4] === undefined ? 1 : parseFloat(m[4]);
  if (m[4]?.endsWith('%')) a /= 100;
  return [Number(m[1]), Number(m[2]), Number(m[3]), a];
}

export type ContrastReading =
  | { kind: 'ok'; result: ContrastResult; text: RGBA; background: RGBA }
  | { kind: 'unknown'; reason: string };

const MEDIA: Record<string, string> = {
  IMG: 'an image', PICTURE: 'an image', VIDEO: 'a video', CANVAS: 'a canvas', IFRAME: 'an embedded page', svg: 'a graphic', OBJECT: 'embedded content', EMBED: 'embedded content',
};

/** The first rendered text inside `el` (its own, not a child element's), as a point to look under. */
function textPoint(el: Element, range: Range | null): { x: number; y: number } | null {
  const rect = (r: DOMRect): { x: number; y: number } | null => (r.width > 0 && r.height > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null);
  if (range) return rect(range.getBoundingClientRect());
  for (const node of el.childNodes) {
    if (node.nodeType !== Node.TEXT_NODE || !(node.textContent ?? '').trim()) continue;
    const r = document.createRange();
    r.selectNodeContents(node);
    const at = rect(r.getBoundingClientRect());
    if (at) return at;
  }
  return null;
}

/**
 * The contrast of the text in `el` (or the clicked word `range`) against what it is drawn on.
 * Walks what is stacked under the text, top to bottom, blending see-through backgrounds until one
 * is opaque. Anything whose colour cannot be known from CSS (an image, a gradient, video, a faded
 * layer, a filter) makes the answer "can't tell" rather than a guess. Null when there is no text.
 */
export function readContrast(el: Element, range: Range | null): ContrastReading | null {
  const at = textPoint(el, range);
  if (!at) return null;
  const textStyle = getComputedStyle(el);
  const fill = textStyle.getPropertyValue('-webkit-text-fill-color');
  const text = parseColor(fill && fill !== textStyle.color && !/currentcolor/i.test(fill) ? fill : textStyle.color);
  if (!text) return { kind: 'unknown', reason: 'its colour cannot be read' };
  if (textStyle.backgroundClip === 'text' || textStyle.webkitBackgroundClip === 'text') return { kind: 'unknown', reason: 'the text is filled with an image or gradient' };

  const stack = document.elementsFromPoint(at.x, at.y).filter((e) => !isRavalElement(e));
  const start = stack.findIndex((e) => e === el || e.contains(el) || el.contains(e));
  const layers: RGBA[] = [];
  for (const e of start >= 0 ? stack.slice(start) : [el, ...stack]) {
    const media = MEDIA[e.tagName];
    if (media && e !== el) return { kind: 'unknown', reason: `the text is over ${media}` };
    const cs = getComputedStyle(e);
    if (parseFloat(cs.opacity) < 1) return { kind: 'unknown', reason: 'a layer under or around it is see-through (opacity)' };
    if (cs.filter !== 'none' || cs.backdropFilter !== 'none' || (cs.mixBlendMode && cs.mixBlendMode !== 'normal')) return { kind: 'unknown', reason: 'a filter or blend mode changes its colours' };
    if (cs.backgroundImage !== 'none') return { kind: 'unknown', reason: /gradient/.test(cs.backgroundImage) ? 'the text is over a gradient' : 'the text is over a background image' };
    const bg = parseColor(cs.backgroundColor);
    if (bg && bg[3] > 0) {
      layers.push(bg);
      if (bg[3] >= 1) break;
    }
  }
  // Nothing opaque under it: the page's canvas, white unless a page says otherwise.
  let background = WHITE;
  for (const layer of layers.reverse()) background = layer[3] >= 1 ? layer : over(layer, background);
  const size = parseFloat(textStyle.fontSize) || 16;
  const weight = parseInt(textStyle.fontWeight, 10) || 400;
  return { kind: 'ok', result: judgeContrast(text, background, size, weight), text, background };
}

// ─── Target size ───────────────────────────────────────────────────────────────

const INTERACTIVE = [
  'a[href]', 'button', 'input:not([type="hidden"])', 'select', 'textarea', 'summary',
  '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]', '[role="switch"]', '[role="tab"]',
  '[role="menuitem"]', '[role="option"]', '[tabindex]:not([tabindex="-1"])',
].join(',');

export interface TargetReading { el: Element; result: TargetResult }

const toBox = (r: DOMRect): Box => ({ x: r.left, y: r.top, w: r.width, h: r.height });

/** A link or control in a line of text: its parent has words of its own beside it. */
function inSentence(target: Element): boolean {
  if (getComputedStyle(target).display !== 'inline') return false;
  const parent = target.parentElement;
  if (!parent) return false;
  let words = '';
  for (const node of parent.childNodes) if (node !== target && node.nodeType === Node.TEXT_NODE) words += node.textContent ?? '';
  return words.trim().length > 0;
}

/** The size check for the clickable thing `el` is (or is inside), or null when it is not clickable. */
export function readTarget(el: Element): TargetReading | null {
  const target = el.closest(INTERACTIVE);
  if (!target || isRavalElement(target)) return null;
  const rect = target.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  // Neighbours within reach of its 24px circle; nested controls are part of it, not neighbours.
  const reach = 48;
  const others: Box[] = [];
  for (const o of document.querySelectorAll(INTERACTIVE)) {
    if (o === target || o.contains(target) || target.contains(o) || isRavalElement(o)) continue;
    const r = o.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    if (r.right < rect.left - reach || r.left > rect.right + reach || r.bottom < rect.top - reach || r.top > rect.bottom + reach) continue;
    others.push(toBox(r));
  }
  return { el: target, result: judgeTarget(toBox(rect), others, inSentence(target)) };
}
