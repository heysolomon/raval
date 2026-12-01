/**
 * The Layout card: what the page's layout is, switches to draw it, and steppers to correct it.
 * It opens under the toolbar like the Tokens card (L, or More → Layout). Built with DOM calls so
 * every value from the page goes in as text.
 */
import { UI, prefersReducedMotion } from '../tokens';
import {
  getLayoutView, onLayoutChange, setLayoutShown, canShow, adjustGrid, adjustRhythm, revertLayout,
  saveLayoutPreset, forgetLayoutPreset, scanLayout, type LayoutView,
} from './index';

type Attrs = Record<string, string>;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, style = '', attrs: Attrs = {}, ...children: (Node | string | null)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (style) el.style.cssText = style;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const c of children) if (c !== null) el.append(c);
  return el;
}

const n = (v: number): string => v.toLocaleString('en-US', { maximumFractionDigits: 1 });
const pct = (v: number): string => `${Math.round(v * 100)}%`;

const BTN = `
  background:none;border:1px solid ${UI.border};border-radius:5px;padding:4px 8px;
  font-size:10px;font-weight:500;font-family:inherit;letter-spacing:-0.01em;
  color:${UI.textSecondary};cursor:pointer;outline:none;transition:background 0.12s;
`;

/** Turning a switch on with nothing found starts one to adjust; only a missing spacing scale can't be drawn. */
const canSwitch = (id: keyof LayoutView['show']): boolean => id !== 'offScale' || canShow(id);

/** The same switch as the Options card's. */
function toggle(id: keyof LayoutView['show'], label: string, on: boolean): HTMLButtonElement {
  const enabled = canSwitch(id);
  on = on && canShow(id);
  const knob = h('span', `
    position:absolute;top:2px;left:${on ? '15px' : '2px'};width:13px;height:13px;border-radius:50%;
    background:#fff;box-shadow:0 1px 3px rgba(0,0,0,0.22);transition:left 0.18s cubic-bezier(0.4,0,0.2,1);
  `);
  return h('button', `
    position:relative;width:30px;height:17px;border-radius:9px;border:none;cursor:${enabled ? 'pointer' : 'default'};padding:0;flex-shrink:0;
    background:${on ? UI.accent : 'rgba(0,0,0,0.12)'};opacity:${enabled ? 1 : 0.4};outline:none;transition:background 0.2s cubic-bezier(0.22,1,0.36,1);
  `, {
    'data-layout-toggle': id, role: 'switch', 'aria-checked': String(on), 'aria-label': label,
    title: enabled ? label : 'Nothing to show on this page', ...(enabled ? {} : { disabled: '', 'aria-disabled': 'true' }),
  }, knob);
}

/** A stepper in a recessed track, like the segmented controls: label, then − value +. */
function stepper(id: string, label: string, value: string, unit = ''): HTMLElement {
  const btn = (dir: '-1' | '1', glyph: string): HTMLButtonElement => h('button', `
    width:24px;height:20px;border-radius:5px;border:none;background:transparent;color:${UI.textSecondary};
    font-family:inherit;font-size:13px;line-height:1;cursor:pointer;padding:0;outline:none;transition:background 0.12s;
  `, { 'data-layout-step': id, 'data-dir': dir, 'aria-label': `${dir === '1' ? 'More' : 'Less'} ${label.toLowerCase()}` }, glyph);
  return h('div', 'display:flex;align-items:center;gap:8px;', {},
    h('span', `width:44px;flex-shrink:0;font-size:11px;color:${UI.textSecondary};letter-spacing:-0.01em;`, {}, label),
    h('div', `flex:1;display:flex;align-items:center;justify-content:space-between;background:${UI.track};border-radius:7px;padding:2px;`, {},
      btn('-1', '−'),
      h('span', `font-family:${UI.mono};font-size:11px;color:${UI.textPrimary};`, { 'data-layout-value': id }, value + (value !== '–' ? unit : '')),
      btn('1', '+'),
    ),
  );
}

const caption = (text: string, more: string[] = []): HTMLElement =>
  h('div', `font-size:10px;color:${UI.textMuted};letter-spacing:-0.01em;line-height:1.4;`, more.length ? { title: more.join('\n') } : {}, text);

/**
 * One row, as in the Options card: label, what was found in muted text, switch. While the switch is
 * on, the row opens to its controls; off, it is a single line.
 */
function row(id: keyof LayoutView['show'], label: string, toggleLabel: string, summary: string, on: boolean, detail: HTMLElement[], last: boolean): HTMLElement {
  const open = on && canShow(id);
  const body = open ? h('div', 'display:flex;flex-direction:column;gap:6px;padding:4px 0 4px;', { 'data-layout-detail': id }, ...detail) : null;
  return h('div', `padding:6px 0;${last ? '' : `border-bottom:1px solid ${UI.borderSubtle};`}`, {},
    h('div', 'display:flex;align-items:center;gap:8px;min-height:20px;', {},
      h('span', `flex:1;font-size:12px;color:${UI.textSecondary};letter-spacing:-0.01em;`, {}, label),
      // Open, the controls show the value; closed, this is all there is to read
      open ? null : h('span', `font-size:11px;color:${UI.textMuted};letter-spacing:-0.01em;white-space:nowrap;`, { 'data-layout-headline': label }, summary),
      toggle(id, toggleLabel, on),
    ),
    body,
  );
}

function columnsRow(v: LayoutView): HTMLElement {
  const c = v.report?.columns;
  const g = v.grid;
  const summary = g ? `${g.count} col${g.count === 1 ? '' : 's'}` : 'None';
  const source = v.edited ? (v.saved ? `Saved for ${v.site}` : 'Set by hand')
    : !c ? 'Set by hand'
    : c.source === 'css-grid' ? 'From the page’s CSS grid'
    : `Fitted to ${pct(c.fit)} of block edges`;
  const more: string[] = [];
  if (g) {
    const col = g.tracks.length ? g.tracks.map(n).join(' / ') : n((g.width - (g.count - 1) * g.gutter) / g.count);
    more.push(`${col}px columns, ${n(g.width)}px wide`);
  }
  return row('columns', 'Columns', 'Show columns', summary, v.show.columns, [
    stepper('count', 'Count', g ? String(g.count) : '–'),
    stepper('gutter', 'Gutter', g ? n(g.gutter) : '–', 'px'),
    caption(source, more),
  ], false);
}

function spacingRow(v: LayoutView): HTMLElement {
  const s = v.report?.spacing;
  if (!s || !s.base) {
    return row('offScale', 'Spacing scale', 'Outline spacing off the scale', 'None', false, [], false);
  }
  const steps = [...s.steps].slice(0, 9).sort((a, b) => a.px - b.px);
  const chips = h('div', 'display:flex;flex-wrap:wrap;gap:4px;', {},
    ...steps.map((c) => h('span', `
      font-family:${UI.mono};font-size:10px;color:${UI.textSecondary};background:${UI.track};
      border-radius:4px;padding:2px 5px;
    `, { title: `${c.count} use${c.count === 1 ? '' : 's'}` }, n(c.px))),
  );
  const off = `${n(s.base)}px scale · ${v.offCount ? `${n(v.offCount)} element${v.offCount === 1 ? '' : 's'} off it, outlined` : 'everything is on it'}`;
  const more = [`${pct(s.coverage)} of ${n(s.total)} spacing values are on it`, ...(s.halfSteps ? [`Half steps (${n(s.base / 2)}px) below 16px`] : [])];
  return row('offScale', 'Spacing scale', 'Outline spacing off the scale', `${n(s.base)}px`, v.show.offScale, [chips, caption(off, more)], false);
}

function rhythmRow(v: LayoutView): HTMLElement {
  const r = v.report?.rhythm;
  const unit = v.rhythm;
  const found = !!(r && r.unit && unit === r.unit);
  const more: string[] = [];
  if (r) more.push(`On ${n(found ? r.unit : 4)}px: line heights ${pct(r.lineHeights)}, spacing ${pct(r.spacing)}`);
  if (r?.body) more.push(`Body text line height ${n(r.body)}px`);
  const source = found ? 'Found on the page' : v.saved && v.edited ? `Saved for ${v.site}` : 'Set by hand';
  return row('rhythm', 'Baseline grid', 'Show baseline grid', unit ? `${n(unit)}px` : 'None', v.show.rhythm, [
    stepper('rhythm', 'Unit', unit ? n(unit) : '–', 'px'),
    caption(source, more),
  ], true);
}

/** Only there once there is something to keep or undo. */
function footer(v: LayoutView): HTMLElement | null {
  const changed = v.edited || v.show.rhythm || v.show.offScale;
  if (!v.saved && !changed) return null;
  const left = v.edited ? h('button', BTN, { 'data-layout-action': 'revert' }, 'Reset') : h('span', '');
  const right = v.saved && !v.edited
    ? h('div', 'display:flex;align-items:center;gap:8px;', {},
      h('span', `font-size:10px;color:${UI.textMuted};`, {}, `Saved for ${v.site}`),
      h('button', BTN, { 'data-layout-action': 'forget' }, 'Forget'))
    : h('button', `${BTN}color:${UI.textPrimary};`, { 'data-layout-action': 'save', title: `Use this on ${v.site} next time` }, 'Save for this site');
  return h('div', `display:flex;align-items:center;justify-content:space-between;padding:8px 0 0;margin-top:4px;border-top:1px solid ${UI.borderSubtle};`, {}, left, right);
}

/** Rows that just opened fade and slide in, as the Options card's sections do; ones already open stay still. */
function reveal(body: HTMLElement, wasOpen: Set<string>): Set<string> {
  const open = new Set<string>();
  body.querySelectorAll<HTMLElement>('[data-layout-detail]').forEach((el) => {
    const id = el.dataset['layoutDetail']!;
    open.add(id);
    if (wasOpen.has(id) || prefersReducedMotion()) return;
    el.style.opacity = '0';
    el.style.transform = 'translateY(-4px)';
    void el.offsetHeight;
    el.style.transition = `opacity 160ms ${UI.easeOut}, transform 160ms ${UI.easeOut}`;
    el.style.opacity = '1';
    el.style.transform = 'none';
  });
  return open;
}

let openRows = new Set<string>();

function render(body: HTMLElement): void {
  const v = getLayoutView();
  body.replaceChildren(
    v.report
      ? h('div', 'padding:4px 12px 10px;', {}, columnsRow(v), spacingRow(v), rhythmRow(v), footer(v))
      : h('div', `padding:14px 12px;font-size:12px;color:${UI.textMuted};`, {}, 'Reading the page…'),
  );
  openRows = reveal(body, openRows);
}

/** Builds the card. Its `back-to-main` button is handled by the panel, as the Tokens card's is. */
export function buildLayoutCard(): HTMLElement {
  const back = h('button', `
    display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:5px;
    background:none;border:none;cursor:pointer;color:${UI.textMuted};font-size:13px;line-height:1;font-family:inherit;outline:none;
  `, { 'data-action': 'back-to-main', 'aria-label': 'Back' }, '←');
  const rescan = h('button', BTN, { 'data-layout-action': 'rescan', title: 'Read the page again' }, 'Rescan');
  const body = h('div', 'overflow-y:auto;max-height:calc(100vh - 160px);', { 'data-layout-body': '' });
  const card = h('div', 'width:100%;display:flex;flex-direction:column;', { 'data-layout-view': '' },
    h('div', 'display:flex;align-items:center;justify-content:space-between;padding:12px 14px 10px;flex-shrink:0;', {},
      h('div', 'display:flex;align-items:center;gap:6px;', {}, back,
        h('span', `font-size:12px;font-weight:600;letter-spacing:-0.03em;color:${UI.textPrimary};`, {}, 'Layout')),
      rescan,
    ),
    h('div', `height:1px;background:${UI.borderSubtle};flex-shrink:0;`),
    body,
  );

  card.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const sw = t.closest<HTMLElement>('[data-layout-toggle]');
    if (sw) {
      const kind = sw.dataset['layoutToggle'] as keyof LayoutView['show'];
      const on = sw.getAttribute('aria-checked') !== 'true';
      if (on && !canShow(kind)) {
        // Nothing found: start a 12 × 24px grid or an 8px baseline to adjust from
        if (kind === 'columns') adjustGrid({});
        else if (kind === 'rhythm') adjustRhythm(0);
      } else setLayoutShown(kind, on);
      return;
    }
    const step = t.closest<HTMLElement>('[data-layout-step]');
    if (step) {
      const dir = Number(step.dataset['dir']);
      const id = step.dataset['layoutStep'];
      if (id === 'count') adjustGrid({ count: dir });
      else if (id === 'gutter') adjustGrid({ gutter: dir * 4 });
      else if (id === 'rhythm') adjustRhythm(dir);
      return;
    }
    const action = t.closest<HTMLElement>('[data-layout-action]')?.dataset['layoutAction'];
    if (action === 'rescan') void scanLayout();
    else if (action === 'revert') revertLayout();
    else if (action === 'save') void saveLayoutPreset();
    else if (action === 'forget') void forgetLayoutPreset();
  });

  render(body);
  onLayoutChange(() => { if (card.isConnected) render(body); });
  return card;
}
