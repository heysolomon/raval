/**
 * Reads the page for layout detection: every visible element's box (in page coordinates) and
 * the computed values detect.ts looks at. Raval's own UI, hidden elements and empty boxes are
 * left out, and the walk stops at MAX_ELEMENTS so a huge page stays quick.
 */
import { isRavalElement } from '../utils';
import type { Page, Sample } from './detect';

const MAX_ELEMENTS = 6000;
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'HEAD', 'BR', 'WBR', 'svg', 'SVG', 'PATH']);

const px = (v: string): number => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

/** Track sizes from a computed `grid-template-columns` ("300px 300px 300px", with any [line names] removed). */
export function parseTracks(value: string): number[] {
  if (!value || value === 'none') return [];
  return value.replace(/\[[^\]]*\]/g, ' ').trim().split(/\s+/).map(parseFloat).filter((n) => Number.isFinite(n) && n > 0);
}

/** A column count a class name states: Bootstrap's `col-md-4` means a 12-column grid. */
function hintOf(el: Element): number {
  const cls = typeof el.className === 'string' ? el.className : '';
  if (!cls) return 0;
  if (/(^|\s)col(-(xs|sm|md|lg|xl|xxl))?-\d{1,2}(\s|$)/.test(cls)) return 12;
  return 0;
}

/** Text the element holds itself, not through its children. */
function ownText(el: Element): number {
  let chars = 0;
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) chars += (node.textContent ?? '').trim().length;
  }
  return chars;
}

export interface Collected {
  samples: Sample[];
  /** The element each sample was read from, in the same order, for drawing on top of it later. */
  elements: Element[];
  page: Page;
}

export function collectLayout(doc: Document = document): Collected {
  const view = doc.defaultView ?? window;
  const sx = view.scrollX;
  const sy = view.scrollY;
  const root = doc.documentElement;
  const page: Page = { width: root.clientWidth, height: Math.max(root.scrollHeight, doc.body?.scrollHeight ?? 0) };

  const samples: Sample[] = [];
  const elements: Element[] = [];
  const index = new Map<Element, number>();
  const walker = doc.createTreeWalker(doc.body ?? root, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) => {
      const el = node as Element;
      if (SKIP.has(el.tagName) || isRavalElement(el)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  for (let node = walker.nextNode(); node && samples.length < MAX_ELEMENTS; node = walker.nextNode()) {
    const el = node as Element;
    const cs = view.getComputedStyle(el);
    // Hidden elements are left out; their children have no box either and fall out at the size check.
    if (cs.display === 'none' || cs.display === 'contents') continue;
    if (cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;

    // The nearest ancestor that was kept, so siblings are those that share it.
    let parent = -1;
    for (let up = el.parentElement; up; up = up.parentElement) {
      const i = index.get(up);
      if (i !== undefined) { parent = i; break; }
    }

    const margin: Sample['margin'] = [px(cs.marginTop), px(cs.marginRight), px(cs.marginBottom), px(cs.marginLeft)];
    const padding: Sample['padding'] = [px(cs.paddingTop), px(cs.paddingRight), px(cs.paddingBottom), px(cs.paddingLeft)];
    const x = r.left + sx;
    // Centred by auto margins: equal side margins and centred in its parent's content box.
    let autoX = false;
    if (margin[3] > 0.5 && Math.abs(margin[3] - margin[1]) <= 1 && el.parentElement) {
      const p = el.parentElement.getBoundingClientRect();
      const pcs = view.getComputedStyle(el.parentElement);
      const pl = p.left + px(pcs.paddingLeft) + px(pcs.borderLeftWidth);
      const pr = p.right - px(pcs.paddingRight) - px(pcs.borderRightWidth);
      autoX = Math.abs((pl + pr) / 2 - (r.left + r.width / 2)) <= 1;
    }

    const sample: Sample = {
      x, y: r.top + sy, w: r.width, h: r.height, display: cs.display, margin, padding,
      rowGap: cs.rowGap === 'normal' ? 0 : px(cs.rowGap),
      columnGap: cs.columnGap === 'normal' ? 0 : px(cs.columnGap),
      autoX, parent, hint: hintOf(el),
    };

    if (cs.display === 'grid' || cs.display === 'inline-grid') {
      const tracks = parseTracks(cs.gridTemplateColumns);
      if (tracks.length >= 2) {
        const left = x + px(cs.borderLeftWidth) + padding[3];
        const width = r.width - px(cs.borderLeftWidth) - px(cs.borderRightWidth) - padding[1] - padding[3];
        sample.grid = { tracks, left, width };
      }
    }

    const chars = ownText(el);
    if (chars > 0) {
      const fontSize = px(cs.fontSize);
      sample.text = { lineHeight: cs.lineHeight === 'normal' ? NaN : px(cs.lineHeight), fontSize, chars };
    }

    index.set(el, samples.length);
    samples.push(sample);
    elements.push(el);
  }

  return { samples, elements, page };
}
