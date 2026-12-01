/**
 * Layout: what the page was built on (columns, spacing scale, vertical rhythm), drawn over it.
 *
 * Scanning reads the page (collect.ts) and works the system out (detect.ts). The grid shown can
 * then be adjusted, and saved for the site: the next visit draws the saved grid in the container
 * found at that window width. What is shown stays on the page across tools, like guides, and is
 * painted on the persistent layer.
 */
import { collectLayout, type Collected } from './collect';
import { detectLayout, offScale, type LayoutReport, type OffValue } from './detect';
import { markRgba, getMarkColor } from '../mark-color';
import { onPageChange } from '../page-scope';
import { markActive } from '../frame';

export interface Grid {
  count: number;
  gutter: number;
  /** Where the grid starts and how wide it is, in page px. */
  left: number;
  width: number;
  /** Track widths when they differ (read from CSS); empty for equal columns. */
  tracks: number[];
}

export interface LayoutView {
  report: LayoutReport | null;
  /** The grid drawn: what was found, or what was set by hand or saved. */
  grid: Grid | null;
  /** True when the grid or rhythm differs from what was found. */
  edited: boolean;
  rhythm: number;
  show: { columns: boolean; rhythm: boolean; offScale: boolean };
  /** How many elements have spacing off the scale. */
  offCount: number;
  saved: boolean;
  /** The site presets are kept for. */
  site: string;
}

interface Preset {
  columns: { count: number; gutter: number } | null;
  rhythm: number;
  show: LayoutView['show'];
}

const PRESET_KEY = 'raval_layout:';
const RESCAN_MS = 250;
/** Outlines drawn at once, so a page with spacing off everywhere stays readable and quick. */
const MAX_OFF_DRAWN = 80;

let report: LayoutReport | null = null;
let collected: Collected | null = null;
let grid: Grid | null = null;
let rhythm = 0;
let edited = false;
let saved = false;
let show: LayoutView['show'] = { columns: false, rhythm: false, offScale: false };
let off: { el: Element; values: OffValue[] }[] = [];
const listeners = new Set<() => void>();
let resizeTimer: ReturnType<typeof setTimeout> | null = null;
let listening = false;

const site = (): string => window.location.host || window.location.origin;

function notify(): void {
  markActive();
  for (const fn of listeners) fn();
}

export function onLayoutChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getLayoutView(): LayoutView {
  return { report, grid, edited, rhythm, show: { ...show }, offCount: off.length, saved, site: site() };
}

export function isLayoutShown(): boolean {
  return show.columns || show.rhythm || show.offScale;
}

/** The grid found, as a drawable grid. */
function gridFromReport(r: LayoutReport): Grid | null {
  const c = r.columns;
  return c ? { count: c.count, gutter: c.gutter, left: c.left, width: c.width, tracks: c.tracks } : null;
}

/** Where a grid set by hand or saved goes: the grid found, else the container, else the whole page. */
function frame(): { left: number; width: number } {
  const c = report?.columns ?? report?.container;
  if (c) return { left: c.left, width: c.width };
  return { left: 0, width: document.documentElement.clientWidth };
}

function loadPreset(): Promise<Preset | null> {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get(PRESET_KEY + site(), (res) => resolve((res?.[PRESET_KEY + site()] as Preset | undefined) ?? null));
    } catch { resolve(null); }
  });
}

/** Read the page and work out its layout. A saved preset for the site is applied on top. */
export async function scanLayout(): Promise<void> {
  const first = report === null;
  collected = collectLayout(document);
  report = detectLayout(collected.samples, collected.page);
  const preset = first ? await loadPreset() : null;
  if (first) saved = preset !== null;
  const at = frame();
  if (preset) {
    grid = preset.columns ? { count: preset.columns.count, gutter: preset.columns.gutter, left: at.left, width: at.width, tracks: [] } : null;
    rhythm = preset.rhythm;
    show = { ...preset.show };
  } else if (edited) {
    // Rescanned after a change (the window was resized): keep the columns and gutter that were
    // set, in the container found at this width.
    if (grid) grid = { ...grid, left: at.left, width: at.width, tracks: [] };
  } else {
    grid = gridFromReport(report);
    rhythm = report.rhythm.unit;
    // Opening Layout shows the grid it found; the rest is one switch away.
    if (first) show = { columns: grid !== null, rhythm: false, offScale: false };
  }
  edited = isEdited();
  findOff();
  listen();
  notify();
}

function isEdited(): boolean {
  if (!report) return false;
  const found = gridFromReport(report);
  const sameGrid = grid === null ? found === null : found !== null && found.count === grid.count && found.gutter === grid.gutter;
  return !sameGrid || rhythm !== report.rhythm.unit;
}

function findOff(): void {
  off = [];
  const base = report?.spacing.base ?? 0;
  if (!collected || !base) return;
  collected.samples.forEach((s, i) => {
    const values = offScale(s, base);
    if (values.length) off.push({ el: collected!.elements[i]!, values });
  });
}

/** Rescan on resize (breakpoints change the grid) and forget everything when the page changes. */
function listen(): void {
  if (listening) return;
  listening = true;
  window.addEventListener('resize', () => {
    if (!report) return;
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { void scanLayout(); }, RESCAN_MS);
  }, { passive: true });
  onPageChange(() => resetLayout());
}

export function resetLayout(): void {
  report = null;
  collected = null;
  grid = null;
  rhythm = 0;
  edited = false;
  saved = false;
  off = [];
  show = { columns: false, rhythm: false, offScale: false };
  notify();
}

/** Whether there is anything to draw for a switch: a grid, a rhythm unit, a spacing scale. */
export function canShow(kind: keyof LayoutView['show']): boolean {
  if (kind === 'columns') return grid !== null;
  if (kind === 'rhythm') return rhythm >= 2;
  return (report?.spacing.base ?? 0) > 0;
}

export function setLayoutShown(kind: keyof LayoutView['show'], on: boolean): void {
  if (on && !canShow(kind)) return;
  show = { ...show, [kind]: on };
  notify();
}

/** Change the column count or gutter. With no grid yet, either step starts a 12-column, 24px-gutter one across the container. */
export function adjustGrid(change: { count?: number; gutter?: number }): void {
  const at = frame();
  const fresh = grid === null;
  const base: Grid = grid ?? { count: 12, gutter: 24, left: at.left, width: at.width, tracks: [] };
  const count = fresh ? base.count : Math.min(24, Math.max(1, base.count + (change.count ?? 0)));
  const gutter = fresh ? base.gutter : Math.min(120, Math.max(0, base.gutter + (change.gutter ?? 0)));
  // The columns must still fit.
  if ((base.width - (count - 1) * gutter) / count < 4) return;
  grid = { ...base, count, gutter, tracks: [] };
  show = { ...show, columns: true };
  edited = isEdited();
  notify();
}

/** Change the rhythm unit, in steps of 1px between 2 and 64. With none yet, either step starts at 8px. */
export function adjustRhythm(delta: number): void {
  rhythm = rhythm ? Math.min(64, Math.max(2, rhythm + delta)) : 8;
  show = { ...show, rhythm: true };
  edited = isEdited();
  notify();
}

/** Go back to what was found on the page. */
export function revertLayout(): void {
  if (!report) return;
  grid = gridFromReport(report);
  rhythm = report.rhythm.unit;
  edited = false;
  notify();
}

export async function saveLayoutPreset(): Promise<void> {
  const preset: Preset = { columns: grid ? { count: grid.count, gutter: grid.gutter } : null, rhythm, show: { ...show } };
  await chrome.storage.local.set({ [PRESET_KEY + site()]: preset });
  saved = true;
  notify();
}

export async function forgetLayoutPreset(): Promise<void> {
  await chrome.storage.local.remove(PRESET_KEY + site());
  saved = false;
  revertLayout();
}

// ─── Painting ──────────────────────────────────────────────────────────────────

/** The x of each column's left edge and its width, in page px. */
export function columnRects(g: Grid): { x: number; w: number }[] {
  const out: { x: number; w: number }[] = [];
  if (g.tracks.length === g.count && g.count > 0) {
    let x = g.left;
    for (const t of g.tracks) { out.push({ x, w: t }); x += t + g.gutter; }
    return out;
  }
  const col = (g.width - (g.count - 1) * g.gutter) / g.count;
  for (let i = 0; i < g.count; i++) out.push({ x: g.left + i * (col + g.gutter), w: col });
  return out;
}

function dpr(ctx: CanvasRenderingContext2D): void {
  const d = window.devicePixelRatio || 1;
  ctx.setTransform(d, 0, 0, d, 0, 0);
}

export function paintLayout(ctx: CanvasRenderingContext2D): void {
  if (!isLayoutShown()) return;
  // Line dashes and text settings stay here, not on the guides painted after.
  ctx.save();
  try { paint(ctx); } finally { ctx.restore(); }
}

function paint(ctx: CanvasRenderingContext2D): void {
  dpr(ctx);
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const sx = window.scrollX;
  const sy = window.scrollY;

  if (show.rhythm && rhythm >= 2) {
    // Fine units mean many lines; keep them faint so the page still reads.
    ctx.strokeStyle = markRgba(rhythm < 8 ? 0.09 : 0.16);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = Math.ceil(sy / rhythm) * rhythm; y <= sy + vh; y += rhythm) {
      const vy = Math.round(y - sy) + 0.5;
      ctx.moveTo(0, vy);
      ctx.lineTo(vw, vy);
    }
    ctx.stroke();
  }

  if (show.columns && grid) {
    const cols = columnRects(grid);
    ctx.fillStyle = markRgba(0.08);
    for (const c of cols) ctx.fillRect(c.x - sx, 0, c.w, vh);
    ctx.strokeStyle = markRgba(0.3);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const c of cols) {
      const l = Math.round(c.x - sx) + 0.5;
      const r = Math.round(c.x + c.w - sx) - 0.5;
      ctx.moveTo(l, 0); ctx.lineTo(l, vh);
      ctx.moveTo(r, 0); ctx.lineTo(r, vh);
    }
    ctx.stroke();
  }

  if (show.offScale && off.length) {
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textBaseline = 'middle';
    let drawn = 0;
    for (const { el, values } of off) {
      if (drawn >= MAX_OFF_DRAWN) break;
      if (!el.isConnected) continue;
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw || r.width < 1) continue;
      drawn++;
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = markRgba(0.85);
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(r.left) + 0.5, Math.round(r.top) + 0.5, Math.round(r.width) - 1, Math.round(r.height) - 1);
      ctx.setLineDash([]);
      // The off values, in a small tag on the element's top-left corner.
      const label = values.map((v) => `${v.kind === 'padding' ? 'p' : v.kind === 'margin' ? 'm' : 'gap'} ${v.px}`).join(' · ');
      const w = ctx.measureText(label).width + 8;
      const x = Math.max(0, Math.round(r.left));
      const y = Math.max(0, Math.round(r.top) - 15);
      ctx.fillStyle = getMarkColor();
      ctx.beginPath();
      ctx.roundRect(x, y, w, 14, 3);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(label, x + 4, y + 7.5);
    }
  }
}
