// deck.gl layers for the hurricane and earthquake scenarios. Built per animation frame from precomputed sims, so the
// heavy work (sims) never runs here: only time comparisons and colour lookups keyed by an hour bucket.
import { PathLayer, PolygonLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { H3HexagonLayer } from '@deck.gl/geo-layers';
import type { Layer, PickingInfo } from '@deck.gl/core';
import { cone, entryHeading, exitHeading, LANDFALLS, stormTrack, type HurricaneCell, type HurricaneParams, type HurricaneSim } from './hurricane';
import { compass } from './cells';
import type { QuakeCell, QuakeSim, UsgsQuake } from './quake';
import { quakeTime } from './quake';

type RGBA = [number, number, number, number];

/** P(offline) ramp: calm blue -> amber -> hot red. */
export function riskRgba(p: number, a = 190): RGBA {
  const stops: [number, [number, number, number]][] = [
    [0, [40, 110, 200]],
    [0.25, [90, 170, 255]],
    [0.5, [255, 182, 72]],
    [0.75, [255, 120, 60]],
    [1, [255, 60, 90]],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (p <= stops[i][0]) {
      const [x0, c0] = stops[i - 1];
      const [x1, c1] = stops[i];
      const t = (p - x0) / (x1 - x0);
      return [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t, a];
    }
  }
  return [255, 60, 90, a];
}

/** USGS-style intensity palette (MMI 4 light blue ... 9+ deep red). */
export function mmiRgba(m: number, a = 150): RGBA {
  const pal: [number, [number, number, number]][] = [
    [3, [120, 160, 255]],
    [4, [128, 255, 255]],
    [5, [122, 255, 147]],
    [6, [255, 255, 0]],
    [7, [255, 200, 0]],
    [8, [255, 145, 0]],
    [9, [255, 0, 0]],
    [10, [200, 0, 0]],
  ];
  for (let i = 1; i < pal.length; i++) {
    if (m <= pal[i][0]) {
      const [x0, c0] = pal[i - 1];
      const [x1, c1] = pal[i];
      const t = Math.max(0, (m - x0) / (x1 - x0));
      return [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t, a];
    }
  }
  return [200, 0, 0, a];
}

const OFF: RGBA = [255, 40, 80, 235];
const RESTORED: RGBA = [35, 229, 160, 150];
const ONE = [0];
const NONE: number[] = [];
const RINGS = [0, 1, 2];

// Layers are rebuilt every animation frame, but deck.gl only re-tessellates when `data` changes identity. These caches
// keep the cell lists and storm geometry stable between frames, so a frame only recolours cells (on hour boundaries).
const exposedCache = new WeakMap<HurricaneSim, HurricaneCell[]>();
const feltCache = new WeakMap<QuakeSim, QuakeCell[]>();
let trackCache: { key: string; st: ReturnType<typeof stormTrack>; trackData: { p: [number, number][] }[]; coneData: { p: [number, number][] }[] } | null = null;
let pathCache: { st: unknown; h: number; data: { p: [number, number][] }[] } | null = null;
let pastCache: { sim: QuakeSim; n: number; data: QuakeSim['shocks'] } | null = null;

function trackOf(draft: HurricaneParams) {
  const key = JSON.stringify(draft);
  if (trackCache?.key !== key) {
    const st = stormTrack(draft);
    trackCache = { key, st, trackData: [{ p: st.track }], coneData: [{ p: cone(st.track, st.hdg, Math.max(0, st.landfallH - 24)) }] };
  }
  return trackCache;
}

const GOLD: RGBA = [255, 211, 107, 255];
const COMETS = [0, 1, 2, 3, 4, 5];

/**
 * Path preview shown before a run: a glowing track with comets flowing in the direction of motion, heading arrows, the
 * cone and a pulsing landfall marker. Built from the live slider state, so it follows Fine-tune and Bend while dragging.
 */
export function hurricanePreview(draft: HurricaneParams, time: number): Layer[] {
  const { st, trackData, coneData } = trackOf(draft);
  const n = st.track.length;
  const at = (f: number): [number, number] => {
    const i = Math.max(0, Math.min(n - 2, Math.floor(f)));
    const t = Math.min(1, f - i);
    const a = st.track[i];
    const b = st.track[i + 1];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const comets = COMETS.map((k) => {
    const f = ((time * 0.12 + k / COMETS.length) % 1) * (n - 1);
    return { p: at(f), a: Math.sin(Math.PI * (f / (n - 1))) };
  });
  const step = Math.max(2, Math.round(n / 9));
  const arrows: { p: [number, number]; h: number }[] = [];
  for (let h = Math.round(step / 2); h < n - 1; h += step) arrows.push({ p: st.track[h], h: st.hdg[h] });
  const lf = LANDFALLS.find((l) => l.id === draft.landfall)!;
  const pulse = (time * 0.7) % 1;
  const start = st.track[0];
  const labels = [
    { p: [lf.lon, lf.lat] as [number, number], t: `Landfall · ${lf.name} · moving ${compass(draft.heading)}`, o: [0, 24] as [number, number] },
    { p: start, t: `Storm path · from the ${compass((entryHeading(draft) + 180) % 360)}`, o: [0, -18] as [number, number] },
    { p: st.track[n - 1], t: (draft.bend ?? 0) ? `curving to ${compass(exitHeading(draft))}` : `heading ${compass(exitHeading(draft))}`, o: [0, -16] as [number, number] },
  ];
  return [
    new PolygonLayer({ id: 'pv-cone', data: coneData, getPolygon: (d: { p: [number, number][] }) => d.p, filled: true, stroked: true, getFillColor: [255, 211, 107, 16], getLineColor: [255, 211, 107, 80], lineWidthMinPixels: 1 }),
    new PathLayer({ id: 'pv-glow', data: trackData, getPath: (d: { p: [number, number][] }) => d.p, getColor: [255, 211, 107, 50], getWidth: 16, widthUnits: 'pixels', capRounded: true, jointRounded: true }),
    new PathLayer({ id: 'pv-core', data: trackData, getPath: (d: { p: [number, number][] }) => d.p, getColor: [255, 228, 160, 235], getWidth: 3, widthUnits: 'pixels', capRounded: true, jointRounded: true }),
    new TextLayer({ id: 'pv-arrows', data: arrows, getPosition: (d: (typeof arrows)[number]) => d.p, getText: () => '▲', getAngle: (d: (typeof arrows)[number]) => -d.h, getSize: 15, getColor: GOLD, outlineWidth: 2, outlineColor: [2, 5, 12, 255], fontSettings: { sdf: true }, characterSet: ['▲'] }),
    new ScatterplotLayer({ id: 'pv-comets', data: comets, getPosition: (d: (typeof comets)[number]) => d.p, getRadius: (d: (typeof comets)[number]) => 4 + 4 * d.a, radiusUnits: 'pixels', getFillColor: (d: (typeof comets)[number]) => [255, 245, 215, Math.round(90 + 165 * d.a)], stroked: true, getLineColor: [255, 211, 107, 200], lineWidthMinPixels: 1.5, updateTriggers: { getRadius: [time], getFillColor: [time] } }),
    new ScatterplotLayer({ id: 'pv-landfall-ring', data: [lf], getPosition: (d: typeof lf) => [d.lon, d.lat], getRadius: 6 + pulse * 22, radiusUnits: 'pixels', filled: false, stroked: true, getLineColor: [255, 211, 107, Math.round(230 * (1 - pulse))], lineWidthMinPixels: 2, updateTriggers: { getRadius: [pulse], getLineColor: [pulse] } }),
    new ScatterplotLayer({ id: 'pv-landfall', data: [lf], getPosition: (d: typeof lf) => [d.lon, d.lat], getRadius: 6, radiusUnits: 'pixels', getFillColor: GOLD, stroked: true, getLineColor: [0, 0, 0, 220], lineWidthMinPixels: 1.5 }),
    new TextLayer({
      id: 'pv-labels',
      data: labels,
      getPosition: (d: (typeof labels)[number]) => d.p,
      getText: (d: (typeof labels)[number]) => d.t,
      getPixelOffset: (d: (typeof labels)[number]) => d.o,
      getSize: 12,
      getColor: [255, 236, 190, 255],
      fontWeight: 700,
      background: true,
      getBackgroundColor: [10, 18, 38, 225],
      backgroundPadding: [7, 4],
      getBorderColor: [255, 211, 107, 140],
      getBorderWidth: 1,
      characterSet: 'auto',
      updateTriggers: { getText: [draft.heading, draft.bend, draft.landfall] },
    }),
  ];
}

/** Hurricane layers. `draft` is the live (undebounced) slider state: its track redraws instantly while dragging. */
export function hurricaneLayers(sim: HurricaneSim, draft: HurricaneParams, hour: number, time: number, selHex: string | null, onHover: (c: HurricaneCell | undefined) => void, onClick: (c: HurricaneCell) => void): Layer[] {
  const { st, trackData, coneData } = trackOf(draft);
  const h = Math.max(0, Math.min(st.track.length - 1, Math.floor(hour)));
  const eye = st.track[h];
  const vmax = st.vmax[h];
  const rmw = st.rmwKm[h];
  const xExp = Math.log(Math.max(1.01, vmax / 39)) / Math.log(Math.max(1.5, st.r34Km / rmw));
  // Radius where the symmetric vortex drops to hurricane force (74 mph), from V = Vmax (RMW / r)^x.
  const r64 = vmax > 74 / 0.9 ? rmw * Math.pow((vmax * 0.9) / 74, 1 / xExp) : 0;
  const hourBucket = Math.floor(hour);
  let exposed = exposedCache.get(sim);
  if (!exposed) exposedCache.set(sim, (exposed = sim.cells.filter((c) => c.peak >= 30)));
  const lf = LANDFALLS.find((l) => l.id === draft.landfall)!;
  if (pathCache?.st !== st || pathCache.h !== h) pathCache = { st, h, data: [{ p: st.track.slice(0, h + 1) }] };
  const pastData = pathCache.data;
  return [
    new PolygonLayer({ id: 'hur-cone', data: coneData, getPolygon: (d: { p: [number, number][] }) => d.p, filled: true, stroked: true, getFillColor: [255, 255, 255, 14], getLineColor: [255, 255, 255, 70], lineWidthMinPixels: 1 }),
    new PathLayer({ id: 'hur-track', data: trackData, getPath: (d: { p: [number, number][] }) => d.p, getColor: [255, 255, 255, 110], getWidth: 1.5, widthUnits: 'pixels' }),
    new PathLayer({ id: 'hur-swath', data: pastData, getPath: (d: { p: [number, number][] }) => d.p, getColor: [255, 77, 106, 26], getWidth: st.r34Km * 2000, widthUnits: 'meters', capRounded: true, jointRounded: true }),
    new H3HexagonLayer<HurricaneCell>({
      id: 'hur-cells',
      data: exposed,
      getHexagon: (d) => d.c.h,
      filled: true,
      stroked: true,
      extruded: false,
      getFillColor: (d) => {
        if (d.offline && hourBucket >= d.failH) return hourBucket < d.failH + d.restoreH ? OFF : RESTORED;
        return riskRgba(d.p, 40 + Math.round(d.p * 140));
      },
      getLineColor: (d) => (d.c.h === selHex ? [255, 255, 255, 255] : [8, 16, 31, 90]),
      lineWidthMinPixels: 0.5,
      getLineWidth: (d) => (d.c.h === selHex ? 3 : 0.5),
      lineWidthUnits: 'pixels',
      pickable: true,
      autoHighlight: true,
      highlightColor: [255, 255, 255, 70],
      onHover: (i: PickingInfo<HurricaneCell>) => onHover(i.object ?? undefined),
      onClick: (i: PickingInfo<HurricaneCell>) => i.object && onClick(i.object),
      updateTriggers: { getFillColor: [hourBucket, sim], getLineColor: [selHex], getLineWidth: [selHex] },
    }),
    new ScatterplotLayer({ id: 'hur-r34', data: ONE, getPosition: () => eye, getRadius: st.r34Km * 1000, radiusUnits: 'meters', filled: true, stroked: true, getFillColor: [255, 255, 255, 18], getLineColor: [255, 255, 255, 120], lineWidthMinPixels: 1, updateTriggers: { getPosition: [h, draft], getRadius: [draft] } }),
    new ScatterplotLayer({ id: 'hur-r64', data: r64 > 0 ? ONE : NONE, getPosition: () => eye, getRadius: r64 * 1000, radiusUnits: 'meters', filled: true, stroked: true, getFillColor: [255, 120, 60, 40], getLineColor: [255, 160, 90, 200], lineWidthMinPixels: 1.5, updateTriggers: { getPosition: [h, draft], getRadius: [h, draft] } }),
    new ScatterplotLayer({
      id: 'hur-eye',
      data: RINGS,
      getPosition: () => eye,
      getRadius: (i: number) => rmw * 1000 * (0.35 + i * 0.4) * (1 + 0.06 * Math.sin(time * 2 + i)),
      radiusUnits: 'meters',
      stroked: true,
      filled: false,
      getLineColor: (i: number) => [255, 255, 255, 230 - i * 60],
      lineWidthMinPixels: 2,
      updateTriggers: { getRadius: [time, draft], getPosition: [h, draft] },
    }),
    new ScatterplotLayer({ id: 'hur-landfall', data: [lf], getPosition: (d: typeof lf) => [d.lon, d.lat], getRadius: 5, radiusUnits: 'pixels', getFillColor: [255, 211, 107, 255], stroked: true, getLineColor: [0, 0, 0, 200], lineWidthMinPixels: 1 }),
    new TextLayer({
      id: 'hur-label',
      data: ONE,
      getPosition: () => eye,
      getText: () => `${vmax >= 74 ? `Cat ${vmax >= 157 ? 5 : vmax >= 130 ? 4 : vmax >= 111 ? 3 : vmax >= 96 ? 2 : 1}` : vmax >= 39 ? 'Tropical storm' : 'Depression'} · ${Math.round(vmax)} mph`,
      getSize: 12,
      getColor: [255, 255, 255, 230],
      getPixelOffset: [0, -26],
      fontWeight: 700,
      outlineWidth: 3,
      outlineColor: [2, 5, 12, 255],
      fontSettings: { sdf: true },
      characterSet: 'auto',
      updateTriggers: { getPosition: [h, draft], getText: [h, draft] },
    }),
  ];
}

/** Earthquake layers: shaking + outage cells, rupture, mainshock and aftershock ripples, real USGS events. */
export function quakeLayers(sim: QuakeSim, hour: number, time: number, selHex: string | null, usgs: UsgsQuake[] | null, onHover: (c: QuakeCell | undefined) => void, onClick: (c: QuakeCell) => void, onUsgs: (q: UsgsQuake) => void, onUsgsHover: (q: UsgsQuake | undefined) => void): Layer[] {
  const hb = Math.floor(hour * 2) / 2;
  let felt = feltCache.get(sim);
  if (!felt) feltCache.set(sim, (felt = sim.cells.filter((c) => c.mmi >= 3.5 || c.strong)));
  // Shocks are sorted by time: the visible ones are a prefix, re-sliced only when one more has happened.
  let n = 0;
  while (n < sim.shocks.length && sim.shocks[n].t <= hour) n++;
  if (pastCache?.sim !== sim || pastCache.n !== n) pastCache = { sim, n, data: sim.shocks.slice(0, n) };
  const past = pastCache.data;
  // Ripples: each shock rings outward for ~4 playback units after it happens.
  const unit = (h: number) => quakeTime(h, sim.totalH);
  const ringing = [{ t: 0, lat: sim.params.lat, lon: sim.params.lon, mag: sim.params.mag, depth: sim.params.depthKm }, ...past.filter((s) => s.mag >= 4.2)].filter((s) => time - unit(s.t) >= 0 && time - unit(s.t) < 4);
  const layers: Layer[] = [
    new H3HexagonLayer<QuakeCell>({
      id: 'eq-cells',
      data: felt,
      getHexagon: (d) => d.c.h,
      filled: true,
      stroked: true,
      extruded: false,
      getFillColor: (d) => (d.offline && hb >= d.failH ? OFF : mmiRgba(d.mmi, 50 + Math.min(130, Math.round((d.mmi - 3) * 22)))),
      getLineColor: (d) => (d.c.h === selHex ? [255, 255, 255, 255] : [8, 16, 31, 90]),
      getLineWidth: (d) => (d.c.h === selHex ? 3 : 0.5),
      lineWidthUnits: 'pixels',
      pickable: true,
      autoHighlight: true,
      highlightColor: [255, 255, 255, 70],
      onHover: (i: PickingInfo<QuakeCell>) => onHover(i.object ?? undefined),
      onClick: (i: PickingInfo<QuakeCell>) => i.object && onClick(i.object),
      updateTriggers: { getFillColor: [hb, sim], getLineColor: [selHex], getLineWidth: [selHex] },
    }),
    new PathLayer({ id: 'eq-rupture-glow', data: [{ p: sim.rupture }], getPath: (d: { p: [number, number][] }) => d.p, getColor: [255, 140, 60, 90], getWidth: 10, widthUnits: 'pixels', capRounded: true }),
    new PathLayer({ id: 'eq-rupture', data: [{ p: sim.rupture }], getPath: (d: { p: [number, number][] }) => d.p, getColor: [255, 230, 200, 255], getWidth: 2.5, widthUnits: 'pixels', capRounded: true }),
    new ScatterplotLayer({
      id: 'eq-ripples',
      data: ringing,
      getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat],
      getRadius: (d: { t: number; mag: number }) => (time - unit(d.t)) * 9000 * (d.mag - 3),
      radiusUnits: 'meters',
      stroked: true,
      filled: false,
      getLineColor: (d: { t: number }) => [255, 220, 160, Math.max(0, 220 - (time - unit(d.t)) * 55)],
      lineWidthMinPixels: 2,
      updateTriggers: { getRadius: [time], getLineColor: [time] },
    }),
    new ScatterplotLayer({
      id: 'eq-aftershocks',
      data: past,
      getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat],
      getRadius: (d: { mag: number }) => 1.5 + (d.mag - 3.4) * 2.2,
      radiusUnits: 'pixels',
      getFillColor: [255, 236, 200, 200],
      stroked: true,
      getLineColor: [80, 30, 0, 200],
      lineWidthMinPixels: 0.5,
      updateTriggers: { getRadius: [past.length] },
    }),
    new ScatterplotLayer({ id: 'eq-epicenter', data: ONE, getPosition: () => [sim.params.lon, sim.params.lat], getRadius: 7, radiusUnits: 'pixels', getFillColor: [255, 255, 255, 255], stroked: true, getLineColor: [255, 77, 106, 255], lineWidthMinPixels: 2.5, updateTriggers: { getPosition: [sim] } }),
  ];
  if (usgs?.length)
    layers.push(
      new ScatterplotLayer<UsgsQuake>({
        id: 'eq-usgs',
        data: usgs,
        getPosition: (d) => [d.lon, d.lat],
        getRadius: (d) => 2 + (d.mag - 2.4) * 2.6,
        radiusUnits: 'pixels',
        filled: false,
        stroked: true,
        getLineColor: [157, 123, 255, 230],
        lineWidthMinPixels: 1.5,
        pickable: true,
        onHover: (i: PickingInfo<UsgsQuake>) => onUsgsHover(i.object ?? undefined),
        onClick: (i: PickingInfo<UsgsQuake>) => i.object && onUsgs(i.object),
      }),
    );
  return layers;
}
