import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import DeckGL from '@deck.gl/react';
import { _GlobeView as GlobeView, MapView, FlyToInterpolator, type Layer, type PickingInfo } from '@deck.gl/core';
import { GeoJsonLayer, SolidPolygonLayer, PathLayer } from '@deck.gl/layers';
import * as topo from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { FeatureCollection } from 'geojson';
import { loadJson } from '@/lib/data';

export type MapMode = 'globe' | 'flat';

export interface ViewState {
  longitude: number;
  latitude: number;
  zoom: number;
  pitch?: number;
  bearing?: number;
  transitionDuration?: number;
  transitionInterpolator?: FlyToInterpolator;
}

const geoCache = new Map<string, Promise<FeatureCollection>>();
export function loadCountries(res: '110m' | '50m') {
  const key = res;
  if (!geoCache.has(key)) {
    geoCache.set(
      key,
      loadJson<Topology>(`/data/geo/countries-${res}.json`).then((t) => topo.feature(t, t.objects.countries as GeometryCollection) as unknown as FeatureCollection),
    );
  }
  return geoCache.get(key)!;
}

export function useCountries(res: '110m' | '50m') {
  const [fc, setFc] = useState<FeatureCollection | null>(null);
  useEffect(() => {
    let alive = true;
    loadCountries(res).then((f) => alive && setFc(f));
    return () => {
      alive = false;
    };
  }, [res]);
  return fc;
}

const graticule = (() => {
  const lines: { path: [number, number][] }[] = [];
  for (let lon = -180; lon <= 180; lon += 30) {
    const p: [number, number][] = [];
    for (let lat = -85; lat <= 85; lat += 5) p.push([lon, lat]);
    lines.push({ path: p });
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const p: [number, number][] = [];
    for (let lon = -180; lon <= 180; lon += 5) p.push([lon, lat]);
    lines.push({ path: p });
  }
  return lines;
})();

export function basemapLayers(countries: FeatureCollection | null, mode: MapMode, opts: { land?: [number, number, number, number]; border?: [number, number, number, number] } = {}) {
  const layers: Layer[] = [];
  if (mode === 'globe') {
    layers.push(
      new SolidPolygonLayer({
        id: 'ocean',
        data: [{ polygon: [[-180, 90], [0, 90], [180, 90], [180, -90], [0, -90], [-180, -90]] }],
        getPolygon: (d: { polygon: [number, number][] }) => d.polygon,
        getFillColor: [4, 11, 26, 255],
        stroked: false,
      }),
    );
  }
  layers.push(
    new PathLayer({
      id: 'graticule',
      data: graticule,
      getPath: (d: { path: [number, number][] }) => d.path,
      getColor: [76, 140, 220, 26],
      getWidth: 1,
      widthUnits: 'pixels',
    }),
  );
  if (countries) {
    layers.push(
      new GeoJsonLayer({
        id: 'countries',
        data: countries,
        filled: true,
        stroked: true,
        getFillColor: opts.land ?? [14, 26, 48, 255],
        getLineColor: opts.border ?? [76, 170, 255, 70],
        lineWidthMinPixels: 0.6,
        parameters: { depthTest: false } as never,
      }),
    );
  }
  return layers;
}

export function flyTo(longitude: number, latitude: number, zoom: number, extra: Partial<ViewState> = {}): ViewState {
  return { longitude, latitude, zoom, pitch: 0, bearing: 0, ...extra, transitionDuration: 1800, transitionInterpolator: new FlyToInterpolator({ speed: 1.4 }) };
}

/** GlobeView zoom that makes the globe fill ~78% of the smaller viewport dimension (zoom 1.35 ≈ 480 px globe). */
export function fitGlobeZoom(fill = 0.78) {
  if (typeof window === 'undefined') return 1.5;
  const w = window.innerWidth - 260;
  const h = window.innerHeight;
  return Math.max(0.6, Math.min(2.6, 1.35 + Math.log2((fill * Math.min(w, h)) / 480)));
}

/** deck.gl map wrapper with an offline vector basemap, globe/flat views, and controlled view state. */
export function DeckMap({
  layers,
  mode,
  viewState,
  onViewState,
  onClickEmpty,
  children,
  basemapRes = '110m',
  getCursor,
}: {
  layers: Layer[];
  mode: MapMode;
  viewState: ViewState;
  onViewState: (v: ViewState) => void;
  onClickEmpty?: () => void;
  children?: ReactNode;
  basemapRes?: '110m' | '50m';
  getCursor?: (s: { isDragging: boolean; isHovering: boolean }) => string;
}) {
  const countries = useCountries(basemapRes);
  const view = useMemo(() => (mode === 'globe' ? new GlobeView({ id: 'globe', resolution: 8 }) : new MapView({ id: 'map', repeat: true })), [mode]);
  const all = useMemo(() => [...basemapLayers(countries, mode), ...layers], [countries, mode, layers]);
  return (
    <div className="absolute inset-0" style={{ background: mode === 'globe' ? 'radial-gradient(ellipse at 50% 45%, #0a1630 0%, #02050c 70%)' : '#040b1a' }}>
      <DeckGL
        views={view}
        viewState={viewState as never}
        onViewStateChange={({ viewState: v }) => onViewState(v as ViewState)}
        controller={{ inertia: true, scrollZoom: { speed: 0.02, smooth: true } } as never}
        layers={all}
        getCursor={getCursor ?? (({ isDragging, isHovering }) => (isDragging ? 'grabbing' : isHovering ? 'pointer' : 'grab'))}
        onClick={(info: PickingInfo) => {
          if (!info.object) onClickEmpty?.();
        }}
        parameters={{ cullMode: 'none' } as never}
      />
      {children}
    </div>
  );
}

export const hexToRgb = (hex: string, a = 255): [number, number, number, number] => {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), a];
};

/**
 * Map stage that owns its own animation clock and view state so the surrounding panels don't re-render per frame.
 * `fly` applies a camera transition whenever its identity changes.
 */
export function AnimatedDeckMap({
  build,
  mode,
  initial,
  fly,
  loop,
  playing = true,
  onClickEmpty,
  basemapRes,
  onTime,
  spin,
  resetKey,
}: {
  build: (time: number, zoom: number) => Layer[];
  mode: MapMode;
  initial: ViewState;
  fly?: ViewState | null;
  loop?: { start: number; end: number; speed: number; once?: boolean };
  playing?: boolean;
  onClickEmpty?: () => void;
  basemapRes?: '110m' | '50m';
  onTime?: (t: number) => void;
  spin?: number;
  resetKey?: number;
}) {
  const [vs, setVs] = useState<ViewState>(initial);
  const [time, setTime] = useState(loop?.start ?? 0);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (fly) {
      setVs(fly);
      setTouched(true);
    }
  }, [fly]);
  useEffect(() => {
    if (!spin || touched) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setVs((v) => ({ ...v, longitude: ((v.longitude + spin * dt + 540) % 360) - 180, transitionDuration: 0 }));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [spin, touched]);
  useEffect(() => {
    if (!loop || !playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setTime((t) => {
        let n = t + dt * loop.speed;
        if (n > loop.end) n = loop.once ? loop.end : loop.start;
        return n;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [loop?.start, loop?.end, loop?.speed, loop?.once, playing]);
  useEffect(() => {
    if (resetKey !== undefined) setTime(loop?.start ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);
  const lastTimeEmit = useRef(0);
  useEffect(() => {
    const now = performance.now();
    // Throttled to 4 Hz, but the final frame of a play-once loop always goes out so callers can tell it finished.
    if (onTime && (now - lastTimeEmit.current > 250 || (loop?.once && time >= loop.end))) {
      lastTimeEmit.current = now;
      onTime(time);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [time, onTime]);
  const zoomBucket = Math.round(vs.zoom * 2) / 2;
  const layers = useMemo(() => build(time, zoomBucket), [build, time, zoomBucket]);
  return (
    <DeckMap
      layers={layers}
      mode={mode}
      viewState={vs}
      onViewState={(v) => {
        setTouched(true);
        setVs(v);
      }}
      onClickEmpty={onClickEmpty}
      basemapRes={basemapRes}
    />
  );
}
