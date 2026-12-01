/**
 * Notes are attached to what they are written on, so they follow it when the layout moves
 * (a resize, a banner that opens, content that loads late). Pure: the page is read in annotate.ts.
 */

export interface AnchorCandidate {
  tag: string;
  /** Raval's own UI, which a note is never attached to. */
  raval: boolean;
  width: number;
  height: number;
}

/** Bigger than this share of the viewport is the page's frame (a wrapper, a section), not a thing. */
const MAX_SHARE = 0.6;

/**
 * Which element in the stack under a point (top first, as elementsFromPoint gives it) a note is
 * attached to: the topmost real element that is not the page itself and not most of the screen.
 * -1 when there is none, and the note stays where it was put.
 */
export function pickAnchor(stack: AnchorCandidate[], viewport: { width: number; height: number }): number {
  const limit = viewport.width * viewport.height * MAX_SHARE;
  return stack.findIndex((c) => !c.raval && c.tag !== 'HTML' && c.tag !== 'BODY' && c.width > 0 && c.height > 0 && c.width * c.height <= limit);
}

export interface Anchor<E> {
  el: E;
  /** The note's offset from the element's top-left corner, in px. */
  dx: number;
  dy: number;
}

/** Attach a note at page point (x, y) to an element whose top-left corner is at (left, top) on the page. */
export function attach<E>(el: E, x: number, y: number, left: number, top: number): Anchor<E> {
  return { el, dx: x - left, dy: y - top };
}

/** Where an anchored note goes when its element's top-left corner is at (left, top) on the page. */
export function follow<E>(anchor: Anchor<E>, left: number, top: number): { x: number; y: number } {
  return { x: left + anchor.dx, y: top + anchor.dy };
}
