import { useCallback, useMemo, useState } from 'react';
import { TripsLayer, H3HexagonLayer } from '@deck.gl/geo-layers';
import { ScatterplotLayer } from '@deck.gl/layers';
import type { Layer, PickingInfo } from '@deck.gl/core';
import { Plane, Satellite, Radar, Crosshair } from 'lucide-react';
import { AnimatedDeckMap, fitGlobeZoom, flyTo, type MapMode, type ViewState } from '@/engines/map/DeckMap';
import { useJson } from '@/lib/data';
import { prepFlights, ADSB_CATEGORY, type Flight, type GpsHex } from '@/data/adsb';
import { oceanicFlights, positionAt, type SimFlight } from '@/data/oceanic';
import { DetailPanel, Pill, Section, MetricGrid, Callout, KV } from '@/ui/DetailPanel';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';
import { Segmented, Toggle, Legend, Loading, Kpi } from '@/ui/kit';
import { MarketplaceCallout, SimBadge } from '@/ui/Sources';
import { EChart } from '@/ui/EChart';
import { fmtInt, fmtLatLon } from '@/lib/format';

const INITIAL: ViewState = { longitude: -35, latitude: 38, zoom: fitGlobeZoom() };
const H3_RES3_CELLS = 41162;

type AnyFlight = Flight & { region?: string };
const isSim = (f: AnyFlight) => f.h.startsWith('sim');

function altColor(ft: number): [number, number, number] {
  if (ft < 10000) return [35, 229, 200];
  if (ft < 25000) return [76, 201, 255];
  return [170, 225, 255];
}

export default function SkiesTab() {
  const { data: raw } = useJson<Flight[]>('/data/mkt/flights.json');
  const { data: hexes } = useJson<GpsHex[]>('/data/mkt/gps-hex.json');
  const flights = useMemo(() => (raw ? prepFlights(raw) : null), [raw]);
  const sim = useMemo(() => prepFlights(oceanicFlights()) as SimFlight[], []);
  const [mode, setMode] = useState<MapMode>('globe');
  const [aerotrace, setAeroTrace] = useState(false);
  const [coverage, setCoverage] = useState(true);
  const [sel, setSel] = useState<AnyFlight | null>(null);
  const [fly, setFly] = useState<ViewState | null>(null);
  const [clock, setClock] = useState(0);

  const hover = useCallback((info: PickingInfo<AnyFlight>) => {
    const f = info.object;
    if (!f) return hideTip();
    showTip(
      <TipBody
        title={f.c ?? f.h.toUpperCase()}
        accent={isSim(f) ? '#ffd36b' : '#4cc9ff'}
        rows={[
          ['Source', isSim(f) ? 'Space-based ADS-B (simulated)' : 'Wingbits (Marketplace)'],
          ['Category', ADSB_CATEGORY[f.k ?? ''] ?? f.k ?? '—'],
          ['Max altitude', `${fmtInt(f.a)} ft`],
          ['Ground speed', `${fmtInt(f.g)} kt`],
        ]}
        foot={isSim(f) ? `${f.region} — invisible to ground receivers` : 'Click for flight profile'}
      />,
    );
  }, []);

  const build = useCallback(
    (time: number) => {
      if (!flights) return [] as Layer[];
      const layers: Layer[] = [];
      if (coverage && hexes) {
        layers.push(
          new H3HexagonLayer<GpsHex>({
            id: 'rx-coverage',
            data: hexes,
            getHexagon: (d) => d.h,
            getFillColor: [41, 181, 232, 26],
            getLineColor: [41, 181, 232, 60],
            lineWidthMinPixels: 0.5,
            stroked: true,
            extruded: false,
            pickable: false,
          }),
        );
      }
      const heads = (list: AnyFlight[]) => {
        const out: { f: AnyFlight; pos: [number, number, number] }[] = [];
        for (const f of list) {
          const p = positionAt(f, time);
          if (p) out.push({ f, pos: p });
        }
        return out;
      };
      layers.push(
        new TripsLayer<AnyFlight>({
          id: 'trips-real',
          data: flights,
          getPath: (d) => d.path!,
          getTimestamps: (d) => d.ts!,
          getColor: (d) => altColor(d.a ?? 0),
          widthMinPixels: 1.6,
          trailLength: 360,
          currentTime: time,
          fadeTrail: true,
          capRounded: true,
          pickable: true,
          onHover: hover,
          onClick: (i: PickingInfo<AnyFlight>) => i.object && setSel(i.object),
          parameters: { cullMode: 'none' } as never,
        }),
        new ScatterplotLayer<{ f: AnyFlight; pos: [number, number, number] }>({
          id: 'heads-real',
          data: heads(flights),
          getPosition: (d) => [d.pos[0], d.pos[1]],
          getFillColor: [210, 240, 255, 235],
          getRadius: 2,
          radiusUnits: 'pixels',
          radiusMinPixels: 1.6,
          pickable: true,
          onHover: (i: PickingInfo<{ f: AnyFlight }>) => hover({ ...i, object: i.object?.f } as PickingInfo<AnyFlight>),
          onClick: (i: PickingInfo<{ f: AnyFlight }>) => i.object && setSel(i.object.f),
        }),
      );
      if (aerotrace) {
        layers.push(
          new TripsLayer<AnyFlight>({
            id: 'trips-sim',
            data: sim,
            getPath: (d) => d.path!,
            getTimestamps: (d) => d.ts!,
            getColor: [255, 211, 107],
            widthMinPixels: 1.8,
            trailLength: 420,
            currentTime: time,
            fadeTrail: true,
            capRounded: true,
            pickable: true,
            onHover: hover,
            onClick: (i: PickingInfo<AnyFlight>) => i.object && setSel(i.object),
            parameters: { cullMode: 'none' } as never,
          }),
          new ScatterplotLayer<{ f: AnyFlight; pos: [number, number, number] }>({
            id: 'heads-sim',
            data: heads(sim),
            getPosition: (d) => [d.pos[0], d.pos[1]],
            getFillColor: [255, 236, 170, 245],
            getRadius: 2.2,
            radiusUnits: 'pixels',
            pickable: true,
            onHover: (i: PickingInfo<{ f: AnyFlight }>) => hover({ ...i, object: i.object?.f } as PickingInfo<AnyFlight>),
            onClick: (i: PickingInfo<{ f: AnyFlight }>) => i.object && setSel(i.object.f),
          }),
        );
      }
      return layers;
    },
    [flights, hexes, coverage, aerotrace, sim, hover],
  );

  const altBands = useMemo(() => {
    if (!flights) return [];
    const bands = [
      { name: '< 10k ft', lo: 0, hi: 10000 },
      { name: '10–20k', lo: 10000, hi: 20000 },
      { name: '20–30k', lo: 20000, hi: 30000 },
      { name: '30–35k', lo: 30000, hi: 35000 },
      { name: '35–40k', lo: 35000, hi: 40000 },
      { name: '> 40k', lo: 40000, hi: 1e9 },
    ];
    return bands.map((b) => ({ ...b, n: flights.filter((f) => (f.a ?? 0) >= b.lo && (f.a ?? 0) < b.hi).length }));
  }, [flights]);

  const altOption = useMemo(
    () => ({
      grid: { left: 40, right: 8, top: 8, bottom: 24 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `${v.toLocaleString()} aircraft` },
      xAxis: { type: 'category', data: altBands.map((b) => b.name), axisLabel: { fontSize: 9.5 } },
      yAxis: { type: 'value', axisLabel: { fontSize: 10 }, splitNumber: 3 },
      series: [
        {
          type: 'bar',
          data: altBands.map((b) => b.n),
          barWidth: '60%',
          itemStyle: { borderRadius: [4, 4, 0, 0], color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: '#8fe3ff' }, { offset: 1, color: '#1167e8' }] } },
        },
      ],
    }),
    [altBands],
  );

  if (!flights || !hexes) return <Loading label="Loading Wingbits ADS-B trails" />;

  const covPct = (100 * hexes.length) / H3_RES3_CELLS;
  const t = Math.max(0, clock);
  const clockStr = `12:${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')} UTC`;

  return (
    <div className="absolute inset-0">
      <AnimatedDeckMap build={build} mode={mode} initial={INITIAL} fly={fly} loop={{ start: 0, end: 1260, speed: 40 }} onClickEmpty={() => setSel(null)} spin={mode === 'globe' ? 4 : 0} onTime={setClock} />

      <div className="pointer-events-none absolute bottom-5 left-5 top-28 z-20 flex w-[320px] flex-col gap-3">
        <div className="pointer-events-auto">
          <MarketplaceCallout ids={['wingbits']} compact />
        </div>
        <div className="pointer-events-auto grid grid-cols-2 gap-2">
          <Kpi label="Real aircraft" value={14990} sub="Wingbits · 20 min" tone="#4cc9ff" icon={<Plane size={11} />} />
          <Kpi label="Earth seen by ground rx" value={covPct} format={(v) => `${v.toFixed(1)}%`} sub="of H3 cells with aircraft" tone="#ff4d6a" icon={<Radar size={11} />} />
          <Kpi label="AeroTrace flights / day" value={190000} format={(v) => `${Math.round(v / 1000)}K`} sub="space-based ADS-B (public)" tone="#ffd36b" icon={<Satellite size={11} />} />
          <Kpi label="Hosted payloads" value={75} sub="ADS-B receivers in orbit" tone="#9d7bff" />
        </div>
        <div className="glass pointer-events-auto rounded-xl p-3">
          <div className="flex items-center justify-between">
            <div className="label">Playback</div>
            <span className="mono text-[12px] text-iri-200">{clockStr}</span>
          </div>
          <div className="mono mt-0.5 text-[10.5px] text-slate-500">2025-08-12 · real positions · 40× speed</div>
          <div className="mt-2.5">
            <Segmented
              size="xs"
              value={mode}
              onChange={(m) => {
                setMode(m);
                setFly(m === 'globe' ? { longitude: -35, latitude: 38, zoom: fitGlobeZoom() } : flyTo(-30, 45, 2.6));
              }}
              options={[
                { value: 'globe', label: 'Globe' },
                { value: 'flat', label: 'Flat' },
              ]}
            />
          </div>
          <div className="mt-2 grid grid-cols-1">
            <Toggle on={coverage} onChange={setCoverage} label="Terrestrial receiver coverage" color="#29b5e8" />
            <Toggle on={aerotrace} onChange={setAeroTrace} label={<span className="flex items-center gap-1.5">Add space-based ADS-B <SimBadge /></span>} color="#ffd36b" />
          </div>
          <div className="mt-2">
            <Legend items={[{ color: '#23e5c8', label: '< 10k ft' }, { color: '#4cc9ff', label: '10–25k' }, { color: '#aae1ff', label: 'cruise' }, ...(aerotrace ? [{ color: '#ffd36b', label: 'Oceanic / polar' }] : [])]} />
          </div>
        </div>
        <div className="glass pointer-events-auto rounded-xl p-3">
          <div className="label mb-1">Aircraft by max altitude (real)</div>
          <div className="h-[130px]">
            <EChart option={altOption} />
          </div>
        </div>
        {!aerotrace && (
          <div className="pointer-events-auto">
            <Callout tone="gold" icon={<Satellite size={13} />} title="See the gap?">
              Ground-based receivers lose aircraft a few hundred km offshore. Flip on <b>space-based ADS-B</b> to see what AeroTrace's receivers on every StratoSignal satellite add over oceans and poles.
            </Callout>
          </div>
        )}
      </div>

      <DetailPanel
        open={!!sel}
        onClose={() => setSel(null)}
        tone={sel && isSim(sel) ? 'gold' : 'info'}
        title={sel ? sel.c ?? sel.h.toUpperCase() : ''}
        subtitle={sel ? `${isSim(sel) ? 'Simulated oceanic flight' : `ICAO ${sel.h.toUpperCase()}`} · ${ADSB_CATEGORY[sel.k ?? ''] ?? sel.k ?? ''}` : ''}
        badge={sel && (isSim(sel) ? <Pill tone="gold">Space-based ADS-B · simulated</Pill> : <Pill tone="info">Wingbits ADS-B · Snowflake Marketplace</Pill>)}
      >
        {sel && (
          <>
            <MetricGrid
              items={[
                { label: 'Max altitude', value: fmtInt(sel.a), unit: 'ft' },
                { label: 'Ground speed', value: fmtInt(sel.g), unit: 'kt' },
                { label: 'Reports', value: sel.p.length },
                { label: 'NACp', value: sel.n ?? '—', tone: (sel.n ?? 9) < 8 ? 'bad' : 'ok' },
              ]}
            />
            <Section title="Altitude profile">
              <div className="h-[150px]">
                <EChart
                  option={{
                    grid: { left: 48, right: 10, top: 10, bottom: 24 },
                    tooltip: { trigger: 'axis', valueFormatter: (v: number) => `${v.toLocaleString()} ft` },
                    xAxis: { type: 'category', data: sel.p.map((q) => `+${Math.round(q[3] / 60)}m`), axisLabel: { fontSize: 10 } },
                    yAxis: { type: 'value', axisLabel: { fontSize: 10 } },
                    series: [{ type: 'line', data: sel.p.map((q) => q[2]), smooth: true, symbolSize: 4, lineStyle: { color: isSim(sel) ? '#ffd36b' : '#4cc9ff', width: 2 }, itemStyle: { color: isSim(sel) ? '#ffd36b' : '#4cc9ff' }, areaStyle: { color: isSim(sel) ? 'rgba(255,211,107,.15)' : 'rgba(76,201,255,.15)' } }],
                  }}
                />
              </div>
            </Section>
            <KV
              rows={[
                ['First fix', fmtLatLon(sel.p[0][1], sel.p[0][0])],
                ['Last fix', fmtLatLon(sel.p[sel.p.length - 1][1], sel.p[sel.p.length - 1][0])],
                ['Region', sel.region ?? 'Terrestrial coverage'],
              ]}
            />
            {isSim(sel) ? (
              <Callout tone="gold" icon={<Satellite size={13} />} title="Why this flight matters">
                Over {sel.region}, there is no radar and no ground ADS-B. Space-based surveillance lets controllers reduce separation, approve more efficient tracks and locate aircraft in distress — the service AeroTrace sells to air navigation providers covering &gt;50% of the world's airspace.
              </Callout>
            ) : (
              <Callout tone="info" icon={<Radar size={13} />} title="Real Marketplace data">
                This trajectory comes straight from the Wingbits listing mounted in Snowflake — no ETL, queried in place.
              </Callout>
            )}
            <button
              onClick={() => {
                const q = sel.p[Math.floor(sel.p.length / 2)];
                setFly(flyTo(q[0], q[1], mode === 'globe' ? 3.2 : 5));
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-iri-500/20 py-2 text-[12px] font-medium text-iri-200 hover:bg-iri-500/30"
            >
              <Crosshair size={13} /> Fly to flight
            </button>
          </>
        )}
      </DetailPanel>
    </div>
  );
}
