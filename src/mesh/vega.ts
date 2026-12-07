import type { Result } from 'vega-embed';
import type { TopLevelSpec } from 'vega-lite';
import type { VegaSpec } from './types';

// vega + vega-lite + vega-embed are ~1 MB; load them only when the first chart renders.
let libs: Promise<[typeof import('vega-embed'), typeof import('vega'), typeof import('vega-lite')]> | null = null;
const loadVega = () => (libs ??= Promise.all([import('vega-embed'), import('vega'), import('vega-lite')]));
/** Start fetching the chart libraries early (e.g. when Ask Mesh opens) without blocking. */
export const preloadVega = () => void loadVega();

const PALETTE = ['#4cc9ff', '#23e5c8', '#9d7bff', '#ffd36b', '#ff8a3d', '#ff4d6a', '#5b8cff', '#8aa0c4'];
const PALETTE_LIGHT = ['#0b6fd6', '#0f9a8a', '#6b4fd8', '#b88a00', '#d4621f', '#c8283f', '#3657c9', '#5b6b85'];

/** Global Mesh look for agent charts (dark glass UI). */
export function meshTheme(mode: 'dark' | 'light' = 'dark') {
  const dark = mode === 'dark';
  const text = dark ? '#c8d6ee' : '#1b2638';
  const muted = dark ? '#8ea3c8' : '#5b6b85';
  const grid = dark ? 'rgba(120,170,255,0.09)' : 'rgba(27,38,56,0.09)';
  const domain = dark ? 'rgba(120,170,255,0.22)' : 'rgba(27,38,56,0.25)';
  const range = dark ? PALETTE : PALETTE_LIGHT;
  return {
    background: dark ? 'transparent' : '#ffffff',
    font: 'Inter Variable, Inter, -apple-system, system-ui, sans-serif',
    padding: { left: 4, right: 8, top: 6, bottom: 4 },
    view: { stroke: 'transparent' },
    title: { color: dark ? '#e6efff' : '#0b1a33', fontSize: 13, fontWeight: 600, anchor: 'start', offset: 10, subtitleColor: muted, subtitleFontSize: 11 },
    axis: {
      labelColor: muted,
      titleColor: text,
      titleFontWeight: 500,
      titleFontSize: 11,
      labelFontSize: 10.5,
      gridColor: grid,
      domainColor: domain,
      tickColor: domain,
      labelLimit: 180,
    },
    axisBand: { grid: false },
    legend: { labelColor: text, titleColor: muted, labelFontSize: 10.5, titleFontSize: 10.5, symbolSize: 70, orient: 'bottom', columns: 4, labelLimit: 220 },
    header: { labelColor: text, titleColor: text },
    range: { category: range },
    mark: { color: range[0] },
    bar: { color: range[0], cornerRadiusEnd: 3 },
    line: { color: range[0], strokeWidth: 2.4, point: false },
    point: { color: range[0], filled: true, size: 46 },
    area: { color: range[0], opacity: 0.55 },
    arc: { stroke: dark ? '#060c1a' : '#ffffff', strokeWidth: 2 },
    rule: { color: dark ? '#ffd36b' : '#b88a00' },
    text: { color: text, fontSize: 10.5 },
  };
}

/** Prepares an agent spec for display: theme, explicit pixel size, Mesh colors. */
export function prepareSpec(spec: VegaSpec, opts: { width: number; height?: number; mode?: 'dark' | 'light'; hideTitle?: boolean }): VegaSpec {
  const s: VegaSpec = structuredClone(spec);
  delete s.$schema;
  if (opts.hideTitle) delete s.title;
  const isFacet = s.facet || s.repeat || s.hconcat || s.vconcat || s.concat;
  if (!isFacet) {
    s.width = opts.width;
    s.height = opts.height ?? s.height ?? 240;
  }
  s.autosize = { type: 'fit', contains: 'padding' };
  s.config = { ...meshTheme(opts.mode), ...(s.config ?? {}) };
  // Agent configs only tweak marks; never let them override our background/fonts.
  s.config.background = meshTheme(opts.mode).background;
  s.config.font = meshTheme(opts.mode).font;
  fitTitles(s, opts.width, s.height ?? opts.height ?? 240);
  recolor(s, opts.mode ?? 'dark');
  return s;
}

/**
 * "fit" autosize counts title text as layout space, so an agent title wider than the chart squeezes the plot to zero
 * width (bars vanish in the narrow chat panel). Wrap long chart titles onto two lines and cap every title at the chart size.
 */
function fitTitles(s: VegaSpec, width: number, height: number) {
  const maxChars = Math.max(24, Math.floor((width - 16) / 7.2));
  if (typeof s.title === 'string') s.title = { text: wrapTitle(s.title, maxChars) };
  else if (s.title && typeof s.title.text === 'string') s.title = { ...s.title, text: wrapTitle(s.title.text, maxChars) };
  s.config.title = { ...s.config.title, limit: Math.max(80, width - 8) };
  s.config.axisX = { titleLimit: Math.max(60, width - 48), ...s.config.axisX };
  s.config.axisY = { titleLimit: Math.max(60, height - 8), ...s.config.axisY };
}

function wrapTitle(text: string, maxChars: number): string | string[] {
  if (text.length <= maxChars) return text;
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (line && `${line} ${word}`.length > maxChars) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  // Two lines at most; the title limit ellipsizes whatever still doesn't fit.
  return lines.length > 2 ? [lines[0], lines.slice(1).join(' ')] : lines;
}

// The agent picks Vega's default category10 hexes for single-series marks; map them onto the Mesh palette so
// charts match the app (and the light export stays legible).
const DEFAULT_TO_INDEX: Record<string, number> = { '#1f77b4': 0, '#ff7f0e': 4, '#2ca02c': 1, '#d62728': 5, '#9467bd': 2, '#8c564b': 7, '#e377c2': 2, '#7f7f7f': 7, '#bcbd22': 3, '#17becf': 1 };
function recolor(node: unknown, mode: 'dark' | 'light') {
  const pal = mode === 'dark' ? PALETTE : PALETTE_LIGHT;
  if (Array.isArray(node)) {
    node.forEach((n) => recolor(n, mode));
    return;
  }
  if (!node || typeof node !== 'object') return;
  const o = node as Record<string, unknown>;
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (typeof v === 'string' && (k === 'color' || k === 'fill' || k === 'stroke') && v.toLowerCase() in DEFAULT_TO_INDEX) o[k] = pal[DEFAULT_TO_INDEX[v.toLowerCase()]];
    else if (k !== 'data' && k !== 'datasets') recolor(v, mode);
  }
}

export async function embedChart(el: HTMLElement, spec: VegaSpec, width: number, height: number, hideTitle = false): Promise<Result> {
  const s = prepareSpec(spec, { width, height, hideTitle });
  s.autosize = { type: 'fit', contains: 'padding' };
  const [{ default: embed }] = await loadVega();
  return embed(el, s as never, { actions: false, renderer: 'svg', tooltip: { theme: 'dark' } });
}

/** Renders a spec to a standalone SVG string (no DOM needed) for the shareable HTML export. */
export async function specToSvg(spec: VegaSpec, mode: 'dark' | 'light', width = 820, height = 320, idPrefix = ''): Promise<string> {
  const vl = prepareSpec(spec, { width, height, mode, hideTitle: true });
  vl.autosize = { type: 'fit', contains: 'padding' };
  const [, vega, { compile }] = await loadVega();
  const compiled = compile(vl as TopLevelSpec).spec;
  const view = new vega.View(vega.parse(compiled), { renderer: 'none' });
  try {
    await view.runAsync();
    let svg = await view.toSVG();
    // Make the SVG scale with its container in the exported page.
    svg = svg.replace(/<svg([^>]*?) width="([\d.]+)" height="([\d.]+)"/, (_m, a, w, h) => `<svg${a} width="${w}" height="${h}" style="max-width:100%;height:auto" preserveAspectRatio="xMinYMin meet"`);
    // Several charts share one exported page: namespace clip-path/gradient ids so they can't collide.
    if (idPrefix) {
      svg = svg
        .replace(/\bid="([^"]+)"/g, (_m, id) => `id="${idPrefix}${id}"`)
        .replace(/url\(#([^)]+)\)/g, (_m, id) => `url(#${idPrefix}${id})`)
        .replace(/href="#([^"]+)"/g, (_m, id) => `href="#${idPrefix}${id}"`);
    }
    return svg;
  } finally {
    view.finalize();
  }
}
