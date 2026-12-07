import { useCallback, useMemo, useState } from 'react';
import { TripsLayer } from '@deck.gl/geo-layers';
import { ScatterplotLayer, ArcLayer } from '@deck.gl/layers';
import type { Layer, PickingInfo } from '@deck.gl/core';
import { Ship, ShieldAlert, Anchor, Satellite, Crosshair, TrendingDown } from 'lucide-react';
import { AnimatedDeckMap, flyTo, hexToRgb, type ViewState } from '@/engines/map/DeckMap';
import { useJson } from '@/lib/data';
import { DetailPanel, Pill, Section, MetricGrid, Callout, KV } from '@/ui/DetailPanel';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';
import { Segmented, Toggle, Legend, Loading, Kpi } from '@/ui/kit';
import { MarketplaceCallout } from '@/ui/Sources';
import { EChart } from '@/ui/EChart';
import { fmtInt, fmtLatLon } from '@/lib/format';

interface Vessel {
  m: string;
  nm: string | null;
  t: number | null;
  s: number | null;
  nv: number | null;
  d: string | null;
  dr: number | null;
  p: [number, number, number][];
  sp: 0 | 1;
  j: [number, number, number, number, number][];
  mx: number;
  path?: [number, number][];
  ts?: number[];
}
type Snap = 'feb' | 'mar';

const CATS = [
  { id: 'tanker', name: 'Tanker', color: '#ff8a3d', test: (t: number) => t >= 80 && t <= 89 },
  { id: 'cargo', name: 'Cargo', color: '#4cc9ff', test: (t: number) => t >= 70 && t <= 79 },
  { id: 'passenger', name: 'Passenger', color: '#23e5a0', test: (t: number) => t >= 60 && t <= 69 },
  { id: 'fishing', name: 'Fishing', color: '#ffd36b', test: (t: number) => t === 30 },
  { id: 'service', name: 'Tug / service', color: '#9d7bff', test: (t: number) => (t >= 31 && t <= 59) || t === 52 },
  { id: 'other', name: 'Other / unknown', color: '#8aa0c4', test: () => true },
];
const catOf = (t: number | null) => CATS.find((c) => c.id !== 'other' && t !== null && c.test(t)) ?? CATS[CATS.length - 1];

const NAV: Record<number, string> = {
  0: 'Under way (engine)',
  1: 'At anchor',
  2: 'Not under command',
  3: 'Restricted manoeuvrability',
  4: 'Constrained by draught',
  5: 'Moored',
  6: 'Aground',
  7: 'Engaged in fishing',
  8: 'Under way (sailing)',
  15: 'Undefined',
};

const INITIAL: ViewState = { longitude: 55.2, latitude: 26.0, zoom: 6.1, pitch: 30, bearing: 0 };

function headAt(v: Vessel, t: number): [number, number] | null {
  const p = v.p;
  if (!p.length) return null;
  if (t <= p[0][2]) return [p[0][0], p[0][1]];
  for (let i = 1; i < p.length; i++) {
    if (p[i][2] >= t) {
      const a = p[i - 1];
      const b = p[i];
      if (Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]) > 0.5) return [b[0], b[1]];
      const k = (t - a[2]) / Math.max(1, b[2] - a[2]);
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    }
  }
  const l = p[p.length - 1];
  return [l[0], l[1]];
}

export default function HormuzTab() {
  const { data } = useJson<{ feb: Vessel[]; mar: Vessel[] }>('/data/mkt/hormuz-ais.json');
  const [snap, setSnap] = useState<Snap>('feb');
  const [showJumps, setShowJumps] = useState(true);
  const [cat, setCat] = useState<string | null>(null);
  const [sel, setSel] = useState<Vessel | null>(null);
  const [fly, setFly] = useState<ViewState | null>(null);

  const prepared = useMemo(() => {
    if (!data) return null;
    for (const s of ['feb', 'mar'] as Snap[]) {
      for (const v of data[s]) {
        // split trails at spoof jumps so we don't draw lines across the map
        const pts: [number, number][] = [];
        const ts: number[] = [];
        for (let i = 0; i < v.p.length; i++) {
          const q = v.p[i];
          if (i > 0) {
            const a = v.p[i - 1];
            if (Math.abs(q[0] - a[0]) + Math.abs(q[1] - a[1]) > 0.5) break;
          }
          pts.push([q[0], q[1]]);
          ts.push(q[2]);
        }
        v.path = pts.length >= 2 ? pts : [[v.p[0][0], v.p[0][1]], [v.p[0][0] + 0.0001, v.p[0][1]]];
        v.ts = ts.length >= 2 ? ts : [0, 3600];
      }
    }
    return data;
  }, [data]);

  const stats = useMemo(() => {
    if (!prepared) return null;
    const by = (s: Snap) => {
      const list = prepared[s];
      const cats = Object.fromEntries(CATS.map((c) => [c.id, 0]));
      let moored = 0;
      let spoof = 0;
      let jumps = 0;
      for (const v of list) {
        cats[catOf(v.t).id]++;
        if (v.nv === 1 || v.nv === 5) moored++;
        if (v.sp) spoof++;
        jumps += v.j.length;
      }
      return { n: list.length, cats, moored, spoof, jumps };
    };
    return { feb: by('feb'), mar: by('mar') };
  }, [prepared]);

  const list = useMemo(() => (prepared ? prepared[snap].filter((v) => !cat || catOf(v.t).id === cat) : []), [prepared, snap, cat]);
  const jumps = useMemo(() => list.filter((v) => v.sp).flatMap((v) => v.j.map((j) => ({ v, j }))), [list]);

  const vesselTip = useCallback((v: Vessel | undefined) => {
    if (!v) return hideTip();
    const c = catOf(v.t);
    showTip(
      <TipBody
        title={v.nm ?? `MMSI ${v.m}`}
        accent={v.sp ? '#ff4d6a' : c.color}
        rows={[
          ['Type', `${c.name}${v.t ? ` (${v.t})` : ''}`],
          ['Status', NAV[v.nv ?? 15] ?? '—'],
          ['Speed', v.s !== null ? `${v.s} kn` : '—'],
          ['Destination', v.d ?? '—'],
        ]}
        foot={v.sp ? `⚠ ${v.j.length} impossible position jump${v.j.length > 1 ? 's' : ''} (max ${v.mx} kn implied)` : 'Click for vessel detail'}
      />,
    );
  }, []);

  const build = useCallback(
    (time: number) => {
      const layers: Layer[] = [
        new TripsLayer<Vessel>({
          id: `trips-${snap}`,
          data: list,
          getPath: (d) => d.path!,
          getTimestamps: (d) => d.ts!,
          getColor: (d) => hexToRgb(catOf(d.t).color, 200).slice(0, 3) as [number, number, number],
          widthMinPixels: 1.6,
          trailLength: 1500,
          currentTime: time,
          fadeTrail: true,
          capRounded: true,
          pickable: true,
          onHover: (i: PickingInfo<Vessel>) => vesselTip(i.object),
          onClick: (i: PickingInfo<Vessel>) => i.object && setSel(i.object),
        }),
        new ScatterplotLayer<{ v: Vessel; pos: [number, number] }>({
          id: `heads-${snap}`,
          data: list.map((v) => ({ v, pos: headAt(v, time) })).filter((x): x is { v: Vessel; pos: [number, number] } => !!x.pos),
          getPosition: (d) => d.pos,
          getFillColor: (d) => (d.v.sp ? [255, 77, 106, 255] : hexToRgb(catOf(d.v.t).color, 235)),
          getRadius: (d) => (d.v.sp ? 4 + 2 * Math.sin(time / 60) : 2.4),
          radiusUnits: 'pixels',
          stroked: true,
          getLineColor: (d) => (d.v.sp ? [255, 255, 255, 200] : [0, 0, 0, 0]),
          lineWidthMinPixels: 1,
          pickable: true,
          onHover: (i: PickingInfo<{ v: Vessel }>) => vesselTip(i.object?.v),
          onClick: (i: PickingInfo<{ v: Vessel }>) => i.object && setSel(i.object.v),
          updateTriggers: { getRadius: [time] },
        }),
      ];
      if (showJumps) {
        layers.push(
          new ArcLayer<{ v: Vessel; j: [number, number, number, number, number] }>({
            id: `jumps-${snap}`,
            data: jumps,
            getSourcePosition: (d) => [d.j[0], d.j[1]],
            getTargetPosition: (d) => [d.j[2], d.j[3]],
            getSourceColor: [255, 77, 106, 220],
            getTargetColor: [255, 182, 72, 220],
            getWidth: 1.6,
            getHeight: 0.6,
            greatCircle: false,
            pickable: true,
            onHover: (i: PickingInfo<{ v: Vessel; j: number[] }>) => {
              const d = i.object;
              if (!d) return hideTip();
              showTip(<TipBody title="Impossible position jump" accent="#ff4d6a" rows={[['Vessel', d.v.nm ?? d.v.m], ['Jump', `${d.j[4]} km in ≤10 min`], ['Implied speed', `${d.v.mx} kn`]]} foot="Spoofed or shared AIS identity" />);
            },
            onClick: (i: PickingInfo<{ v: Vessel }>) => i.object && setSel(i.object.v),
          }),
        );
      }
      return layers;
    },
    [list, jumps, snap, showJumps, vesselTip],
  );

  const typeOption = useMemo(() => {
    if (!stats) return {};
    return {
      grid: { left: 92, right: 10, top: 22, bottom: 8 },
      legend: { top: 0, right: 0, itemWidth: 8, itemHeight: 8, textStyle: { fontSize: 10 } },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `${v.toLocaleString()} vessels` },
      xAxis: { type: 'value', axisLabel: { show: false }, splitLine: { show: false } },
      yAxis: { type: 'category', inverse: true, data: CATS.map((c) => c.name), axisLabel: { fontSize: 10.5, color: '#c8d6ee' } },
      series: [
        { name: 'Feb 10', type: 'bar', data: CATS.map((c) => stats.feb.cats[c.id]), itemStyle: { color: '#4cc9ff', borderRadius: 3 }, barGap: '15%', barWidth: 7 },
        { name: 'Mar 15', type: 'bar', data: CATS.map((c) => stats.mar.cats[c.id]), itemStyle: { color: '#ff4d6a', borderRadius: 3 }, barWidth: 7 },
      ],
    };
  }, [stats]);

  if (!prepared || !stats) return <Loading label="Loading Lloyd's List AIS from the Marketplace snapshot" />;
  const cur = stats[snap];
  const dropPct = (100 * (stats.mar.n - stats.feb.n)) / stats.feb.n;

  return (
    <div className="absolute inset-0">
      <AnimatedDeckMap build={build} mode="flat" initial={INITIAL} fly={fly} loop={{ start: 0, end: 3600, speed: 110 }} onClickEmpty={() => setSel(null)} basemapRes="50m" />

      <div className="pointer-events-none absolute bottom-5 left-5 top-28 z-20 flex w-[330px] flex-col gap-3">
        <div className="pointer-events-auto">
          <MarketplaceCallout ids={['lli']} compact />
        </div>
        <div className="glass pointer-events-auto rounded-xl p-3">
          <div className="label mb-1.5">AIS snapshot (one hour each)</div>
          <Segmented
            value={snap}
            onChange={(s) => {
              setSnap(s);
              setSel(null);
            }}
            options={[
              { value: 'feb', label: '10 Feb 2026' },
              { value: 'mar', label: '15 Mar 2026' },
            ]}
          />
          <div className="mt-2 grid grid-cols-1">
            <Toggle on={showJumps} onChange={setShowJumps} label="Impossible position jumps" color="#ff4d6a" />
          </div>
          <div className="mt-1.5">
            <Legend items={CATS.map((c) => ({ color: c.color, label: c.name }))} />
          </div>
        </div>
        <div className="pointer-events-auto grid grid-cols-2 gap-2">
          <Kpi label="Vessels tracked" value={cur.n} sub={snap === 'mar' ? `${dropPct.toFixed(0)}% vs Feb 10` : 'baseline hour'} tone={snap === 'mar' ? '#ff4d6a' : '#4cc9ff'} icon={<Ship size={11} />} />
          <Kpi label="Spoof-like vessels" value={cur.spoof} sub={`${cur.jumps} jumps · ${snap === 'mar' ? `${(stats.mar.spoof / Math.max(1, stats.feb.spoof)).toFixed(0)}× Feb` : 'baseline'}`} tone="#ff4d6a" icon={<ShieldAlert size={11} />} />
          <Kpi label="Tankers" value={cur.cats.tanker} sub="AIS type 80–89" tone="#ff8a3d" />
          <Kpi label="At anchor / moored" value={(100 * cur.moored) / cur.n} format={(v) => `${v.toFixed(0)}%`} sub="waiting, not moving" tone="#ffd36b" icon={<Anchor size={11} />} />
        </div>
        <div className="glass pointer-events-auto rounded-xl p-3">
          <div className="label mb-1 flex items-center gap-1.5">
            <TrendingDown size={11} /> Traffic by vessel type · Feb vs Mar
          </div>
          <div className="h-[170px]">
            <EChart option={typeOption} onClick={(p) => setCat(CATS[p.dataIndex].id === cat ? null : CATS[p.dataIndex].id)} />
          </div>
          {cat && (
            <button onClick={() => setCat(null)} className="mt-1 text-[11px] text-iri-300 hover:underline">
              Filtered to {CATS.find((c) => c.id === cat)?.name} — clear
            </button>
          )}
        </div>
      </div>

      <div className="pointer-events-none absolute bottom-5 right-5 z-10 text-right text-[11px] text-slate-500">Real AIS · 110× playback · hover vessels & red arcs · click to inspect</div>

      <DetailPanel
        open={!!sel}
        onClose={() => setSel(null)}
        tone={sel?.sp ? 'bad' : 'info'}
        title={sel ? sel.nm ?? `MMSI ${sel.m}` : ''}
        subtitle={sel ? `MMSI ${sel.m} · ${catOf(sel.t).name}${sel.t ? ` (AIS type ${sel.t})` : ''}` : ''}
        badge={sel && (sel.sp ? <Pill tone="bad" pulse>Position integrity alert</Pill> : <Pill tone="ok">Track consistent</Pill>)}
      >
        {sel && (
          <>
            <MetricGrid
              items={[
                { label: 'Speed', value: sel.s ?? '—', unit: 'kn' },
                { label: 'Draught', value: sel.dr ?? '—', unit: 'm' },
                { label: 'Status', value: NAV[sel.nv ?? 15] ?? '—' },
                { label: 'Max implied speed', value: fmtInt(sel.mx), unit: 'kn', tone: sel.mx > 60 ? 'bad' : 'ok' },
              ]}
            />
            <KV
              rows={[
                ['Destination', sel.d ?? '—'],
                ['Track points (10-min)', String(sel.p.length)],
                ['First position', fmtLatLon(sel.p[0][1], sel.p[0][0])],
                ['Snapshot', snap === 'feb' ? '2026-02-10 05:00–06:00 UTC' : '2026-03-15 05:00–06:00 UTC'],
              ]}
            />
            {sel.sp ? (
              <>
                <Section title="Impossible jumps">
                  <div className="space-y-1">
                    {sel.j.map((j, i) => (
                      <div key={i} className="flex items-center justify-between rounded-md bg-bad/10 px-2.5 py-1.5 text-[11.5px]">
                        <span className="text-slate-300">
                          {fmtLatLon(j[1], j[0])} → {fmtLatLon(j[3], j[2])}
                        </span>
                        <span className="mono text-bad">{j[4]} km</span>
                      </div>
                    ))}
                  </div>
                </Section>
                <Callout tone="bad" icon={<ShieldAlert size={13} />} title="Spoofed, shared or manipulated AIS">
                  The same MMSI reported positions hundreds of km apart within minutes. That points to GNSS spoofing, a shared/cloned identity, or deliberate AIS manipulation — a common "dark fleet" behavior in this region.
                </Callout>
              </>
            ) : null}
            <Callout tone="gold" icon={<Satellite size={13} />} title="Why StratoSignal matters here">
              AIS is self-reported and easy to spoof. StratoSignal-based LRIT and SSAS report position over an independent, encrypted satellite link, StratoSignal GMDSS keeps distress alerting working in every sea area, and StratoSignal PNT gives ships a GNSS-independent position check.
            </Callout>
            <button
              onClick={() => {
                const q = sel.p[0];
                setFly(flyTo(q[0], q[1], 9, { pitch: 40 }));
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-iri-500/20 py-2 text-[12px] font-medium text-iri-200 hover:bg-iri-500/30"
            >
              <Crosshair size={13} /> Fly to vessel
            </button>
          </>
        )}
      </DetailPanel>
    </div>
  );
}
