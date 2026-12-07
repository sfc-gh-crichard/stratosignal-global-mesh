import { useCallback, useMemo, useState } from 'react';
import { H3HexagonLayer, TripsLayer } from '@deck.gl/geo-layers';
import { PathLayer } from '@deck.gl/layers';
import type { Layer, PickingInfo } from '@deck.gl/core';
import * as h3 from 'h3-js';
import { ShieldAlert, Satellite, Plane, Database, Crosshair } from 'lucide-react';
import { AnimatedDeckMap, fitGlobeZoom, flyTo, type MapMode, type ViewState } from '@/engines/map/DeckMap';
import { useJson } from '@/lib/data';
import { prepFlights, jamScore, jamLevel, JAM_COLOR, NACP_MEANING, ADSB_CATEGORY, REGIONS, regionOf, flightsThroughHex, type Flight, type GpsHex } from '@/data/adsb';
import { DetailPanel, Pill, Section, MetricGrid, Callout, KV } from '@/ui/DetailPanel';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';
import { Segmented, Toggle, Legend, Loading, Kpi } from '@/ui/kit';
import { MarketplaceCallout } from '@/ui/Sources';
import { EChart } from '@/ui/EChart';
import { fmtInt, fmtLatLon } from '@/lib/format';

type Sel = { kind: 'hex'; hex: GpsHex } | { kind: 'flight'; f: Flight } | null;

const INITIAL: ViewState = { longitude: 34, latitude: 43, zoom: 3.2, pitch: 40, bearing: -8 };

export default function GpsTab() {
  const { data: hexes } = useJson<GpsHex[]>('/data/mkt/gps-hex.json');
  const { data: rawFlights } = useJson<Flight[]>('/data/mkt/flights.json');
  const flights = useMemo(() => (rawFlights ? prepFlights(rawFlights) : null), [rawFlights]);
  const [mode, setMode] = useState<MapMode>('flat');
  const [extrude, setExtrude] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [showDegraded, setShowDegraded] = useState(true);
  const [sel, setSel] = useState<Sel>(null);
  const [fly, setFly] = useState<ViewState | null>(null);

  const stats = useMemo(() => {
    if (!hexes) return null;
    let aircraft = 0;
    let bad = 0;
    let high = 0;
    let medium = 0;
    const byRegion = new Map<string, { bad: number; n: number; hexes: number }>();
    for (const h of hexes) {
      aircraft += h.n;
      bad += h.b;
      const lv = jamLevel(jamScore(h));
      if (lv === 'high') high++;
      if (lv === 'medium') medium++;
      const [lat, lon] = h3.cellToLatLng(h.h);
      const r = regionOf(lat, lon);
      const key = r?.id ?? 'rest';
      const cur = byRegion.get(key) ?? { bad: 0, n: 0, hexes: 0 };
      cur.bad += h.b;
      cur.n += h.n;
      if (lv === 'high') cur.hexes++;
      byRegion.set(key, cur);
    }
    return { aircraft, bad, high, medium, byRegion };
  }, [hexes]);

  const degraded = useMemo(() => flights?.filter((f) => f.n !== null && f.n < 8) ?? [], [flights]);
  const healthy = useMemo(() => flights?.filter((f) => f.n !== null && f.n >= 8) ?? [], [flights]);

  const build = useCallback(
    (time: number) => {
      if (!hexes) return [] as Layer[];
      const layers: Layer[] = [
        new H3HexagonLayer<GpsHex>({
          id: 'gps-hex',
          data: hexes,
          getHexagon: (d) => d.h,
          getFillColor: (d) => JAM_COLOR[jamLevel(jamScore(d))],
          getElevation: (d) => {
            const s = jamScore(d);
            return s === null ? 0 : s * 1600;
          },
          extruded: extrude,
          elevationScale: 1,
          stroked: true,
          getLineColor: [255, 255, 255, 30],
          lineWidthMinPixels: 0.4,
          pickable: true,
          autoHighlight: true,
          highlightColor: [255, 255, 255, 90],
          coverage: 0.94,
          material: { ambient: 0.6, diffuse: 0.6, shininess: 40, specularColor: [80, 80, 80] } as never,
          onHover: (info: PickingInfo<GpsHex>) => {
            const d = info.object;
            if (!d) return hideTip();
            const s = jamScore(d);
            const [lat, lon] = h3.cellToLatLng(d.h);
            const lv = jamLevel(s);
            showTip(
              <TipBody
                title={regionOf(lat, lon)?.name ?? fmtLatLon(lat, lon)}
                accent={lv === 'high' ? '#ff4d6a' : lv === 'medium' ? '#ffb648' : '#23e5a0'}
                rows={[
                  ['Aircraft observed', fmtInt(d.n)],
                  ['Degraded GPS (NACp<8)', fmtInt(d.b)],
                  ['Interference score', s === null ? 'too few aircraft' : `${s.toFixed(1)}%`],
                  ['Mean NACp', d.p.toFixed(1)],
                ]}
                foot="Click for affected flights"
              />,
            );
          },
          onClick: (info: PickingInfo<GpsHex>) => info.object && setSel({ kind: 'hex', hex: info.object }),
          updateTriggers: { getElevation: [extrude] },
        }),
      ];
      if (showAll) {
        layers.push(
          new PathLayer<Flight>({
            id: 'healthy-paths',
            data: healthy,
            getPath: (d) => d.path!,
            getColor: [76, 201, 255, 50],
            getWidth: 1,
            widthUnits: 'pixels',
          }),
        );
      }
      if (showDegraded) {
        layers.push(
          new TripsLayer<Flight>({
            id: 'degraded-trips',
            data: degraded,
            getPath: (d) => d.path!,
            getTimestamps: (d) => d.ts!,
            getColor: (d) => ((d.n ?? 0) <= 5 ? [255, 77, 106] : [255, 182, 72]),
            widthMinPixels: 2.4,
            capRounded: true,
            jointRounded: true,
            trailLength: 420,
            currentTime: time,
            fadeTrail: true,
            pickable: true,
            onHover: (info: PickingInfo<Flight>) => {
              const f = info.object;
              if (!f) return hideTip();
              showTip(
                <TipBody
                  title={f.c ?? f.h.toUpperCase()}
                  accent="#ff4d6a"
                  rows={[
                    ['ICAO', f.h.toUpperCase()],
                    ['Avg NACp', `${f.n} (${NACP_MEANING[Math.round(f.n ?? 0)] ?? '—'})`],
                    ['Max altitude', `${fmtInt(f.a)} ft`],
                    ['Ground speed', `${fmtInt(f.g)} kt`],
                  ]}
                  foot="Degraded position accuracy — click for profile"
                />,
              );
            },
            onClick: (info: PickingInfo<Flight>) => info.object && setSel({ kind: 'flight', f: info.object }),
            parameters: { cullMode: 'none' } as never,
          }),
        );
      }
      return layers;
    },
    [hexes, extrude, showAll, showDegraded, degraded, healthy],
  );

  if (!hexes || !flights || !stats) return <Loading label="Loading Wingbits ADS-B from the Marketplace snapshot" />;

  const regionBars = REGIONS.map((r) => ({ r, v: stats.byRegion.get(r.id) ?? { bad: 0, n: 0, hexes: 0 } })).sort((a, b) => b.v.bad / Math.max(1, b.v.n) - a.v.bad / Math.max(1, a.v.n));
  const rest = stats.byRegion.get('rest') ?? { bad: 0, n: 1, hexes: 0 };
  const regionOption = {
    grid: { left: 130, right: 46, top: 8, bottom: 8 },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (ps: { name: string; value: number; dataIndex: number }[]) => {
        const p = ps[0];
        const row = p.dataIndex < regionBars.length ? regionBars[p.dataIndex].v : rest;
        return `<b>${p.name}</b><br/>Degraded aircraft-cells: ${row.bad.toLocaleString()} of ${row.n.toLocaleString()}<br/>Rate: <b>${p.value.toFixed(1)}%</b><br/><span style="color:#8fe3ff">Click to fly there</span>`;
      },
    },
    xAxis: { type: 'value', axisLabel: { show: false }, splitLine: { show: false } },
    yAxis: { type: 'category', inverse: true, data: [...regionBars.map((x) => x.r.name), 'Rest of world'], axisLabel: { fontSize: 11, color: '#c8d6ee' } },
    series: [
      {
        type: 'bar',
        data: [...regionBars.map((x) => (100 * x.v.bad) / Math.max(1, x.v.n)), (100 * rest.bad) / Math.max(1, rest.n)].map((v) => ({
          value: v,
          itemStyle: { color: v > 10 ? '#ff4d6a' : v > 3 ? '#ffb648' : '#23e5a0', borderRadius: 4, shadowBlur: 10, shadowColor: v > 10 ? '#ff4d6a' : 'transparent' },
        })),
        barWidth: 12,
        label: { show: true, position: 'right', formatter: (p: { value: number }) => `${p.value.toFixed(1)}%`, color: '#e6efff', fontSize: 11 },
      },
    ],
  };

  const selHexFlights = sel?.kind === 'hex' ? flightsThroughHex(flights, sel.hex.h) : [];
  const selHexLL = sel?.kind === 'hex' ? h3.cellToLatLng(sel.hex.h) : null;
  const selScore = sel?.kind === 'hex' ? jamScore(sel.hex) : null;

  return (
    <div className="absolute inset-0">
      <AnimatedDeckMap build={build} mode={mode} initial={INITIAL} fly={fly} loop={{ start: 0, end: 1260, speed: 45 }} onClickEmpty={() => setSel(null)} basemapRes="50m" />

      <div className="pointer-events-none absolute bottom-5 left-5 top-28 z-20 flex w-[330px] flex-col gap-3">
        <div className="pointer-events-auto">
          <MarketplaceCallout ids={['wingbits']} note="GPS integrity is computed in Snowflake from each aircraft's broadcast NACp (navigation accuracy) using the GPSJam method, aggregated to H3 cells with H3_LATLNG_TO_CELL_STRING." />
        </div>
        <div className="pointer-events-auto grid grid-cols-2 gap-2">
          <Kpi label="Aircraft analyzed" value={14990} sub="20-min global snapshot" tone="#4cc9ff" />
          <Kpi label="High-interference cells" value={stats.high} sub={`+${stats.medium} medium`} tone="#ff4d6a" icon={<ShieldAlert size={11} />} />
        </div>
        <div className="glass pointer-events-auto rounded-xl p-3">
          <div className="label mb-1">Degraded GPS rate by region</div>
          <div className="h-[200px]">
            <EChart
              option={regionOption}
              onClick={(p) => {
                const r = regionBars[p.dataIndex]?.r;
                if (r) setFly(flyTo(r.view[0], r.view[1], r.view[2], { pitch: 45 }));
              }}
            />
          </div>
        </div>
        <div className="glass pointer-events-auto rounded-xl p-3">
          <Segmented
            size="xs"
            value={mode}
            onChange={(m) => {
              setMode(m);
              setFly(m === 'globe' ? { longitude: 34, latitude: 38, zoom: fitGlobeZoom() } : flyTo(34, 43, 3.2, { pitch: 40, bearing: -8 }));
            }}
            options={[
              { value: 'flat', label: '3D map' },
              { value: 'globe', label: 'Globe' },
            ]}
          />
          <div className="mt-2 grid grid-cols-1">
            <Toggle on={extrude} onChange={setExtrude} label="Extrude by interference" color="#ff4d6a" />
            <Toggle on={showDegraded} onChange={setShowDegraded} label="Degraded-GPS flights (animated)" color="#ffb648" />
            <Toggle on={showAll} onChange={setShowAll} label="All other flights" />
          </div>
          <div className="mt-2">
            <Legend
              items={[
                { color: '#ff4d6a', label: '>10% degraded' },
                { color: '#ffb648', label: '2–10%' },
                { color: '#23e5a0', label: '<2%' },
              ]}
            />
          </div>
        </div>
      </div>

      <div className="pointer-events-none absolute bottom-5 right-5 z-10 max-w-[420px] text-right text-[11px] text-slate-500">
        Snapshot 2025-08-12 12:00–12:20 UTC · hover any cell or trail · click to drill in
      </div>

      <DetailPanel
        open={sel?.kind === 'hex'}
        onClose={() => setSel(null)}
        tone={selScore !== null && selScore > 10 ? 'bad' : selScore !== null && selScore >= 2 ? 'warn' : 'ok'}
        title={selHexLL ? regionOf(selHexLL[0], selHexLL[1])?.name ?? 'Interference cell' : ''}
        subtitle={selHexLL ? `H3 cell ${sel?.kind === 'hex' ? sel.hex.h : ''} · ${fmtLatLon(selHexLL[0], selHexLL[1])}` : ''}
        badge={<Pill tone={selScore !== null && selScore > 10 ? 'bad' : selScore !== null && selScore >= 2 ? 'warn' : 'ok'} pulse>{selScore === null ? 'Low traffic' : `${selScore.toFixed(1)}% interference`}</Pill>}
      >
        {sel?.kind === 'hex' && (
          <>
            <MetricGrid
              items={[
                { label: 'Aircraft observed', value: fmtInt(sel.hex.n) },
                { label: 'Degraded GPS', value: fmtInt(sel.hex.b), tone: sel.hex.b > 0 ? 'bad' : 'ok' },
                { label: 'Mean NACp', value: sel.hex.p.toFixed(1), hint: 'Navigation Accuracy Category for Position' },
                { label: 'ADS-B messages', value: fmtInt(sel.hex.m) },
              ]}
            />
            <Section title={`Flights through this cell (${selHexFlights.length} in sample)`}>
              <div className="max-h-[220px] space-y-1 overflow-y-auto">
                {selHexFlights.slice(0, 40).map((f) => (
                  <button key={f.h} onClick={() => setSel({ kind: 'flight', f })} className="flex w-full items-center justify-between rounded-md bg-white/[0.03] px-2.5 py-1.5 text-[12px] hover:bg-white/[0.07]">
                    <span className="flex items-center gap-2">
                      <Plane size={12} className={(f.n ?? 9) < 8 ? 'text-bad' : 'text-iri-300'} />
                      {f.c ?? f.h.toUpperCase()}
                    </span>
                    <span className="mono" style={{ color: (f.n ?? 9) < 8 ? '#ff4d6a' : '#8aa0c4' }}>
                      NACp {f.n}
                    </span>
                  </button>
                ))}
              </div>
            </Section>
            <Callout tone="gold" icon={<Satellite size={13} />} title="StratoSignal PNT keeps positioning trustworthy">
              StratoSignal's LEO PNT signals are strong, encrypted and independent of GNSS, so a receiver with the StratoSignal PNT ASIC can keep accurate timing and location when GPS is jammed or spoofed — the condition this cell is showing right now.
            </Callout>
            <Callout tone="info" icon={<Database size={13} />} title="How this was computed (Snowflake SQL)">
              <code className="mono block whitespace-pre-wrap text-[10.5px] text-slate-300">{`SELECT H3_LATLNG_TO_CELL_STRING(LA, LO, 3) hex, H,
       AVG(NP) avg_nacp
FROM MKT_WINGBITS_ADSB.PUBLIC.AIRCRAFTPOSITIONDATA
GROUP BY 1, 2  -- then COUNT_IF(avg_nacp < 8)`}</code>
            </Callout>
          </>
        )}
      </DetailPanel>

      <DetailPanel
        open={sel?.kind === 'flight'}
        onClose={() => setSel(null)}
        tone={sel?.kind === 'flight' && (sel.f.n ?? 9) < 8 ? 'bad' : 'info'}
        title={sel?.kind === 'flight' ? sel.f.c ?? sel.f.h.toUpperCase() : ''}
        subtitle={sel?.kind === 'flight' ? `ICAO ${sel.f.h.toUpperCase()} · ${ADSB_CATEGORY[sel.f.k ?? ''] ?? sel.f.k ?? 'Unknown category'}` : ''}
        badge={sel?.kind === 'flight' && <Pill tone={(sel.f.n ?? 9) < 8 ? 'bad' : 'ok'}>{(sel.f.n ?? 9) < 8 ? 'Degraded navigation accuracy' : 'Nominal GPS'}</Pill>}
      >
        {sel?.kind === 'flight' && (
          <>
            <MetricGrid
              items={[
                { label: 'Avg NACp', value: sel.f.n ?? '—', tone: (sel.f.n ?? 9) < 8 ? 'bad' : 'ok' },
                { label: 'Accuracy bound', value: NACP_MEANING[Math.round(sel.f.n ?? 0)] ?? '—' },
                { label: 'Max altitude', value: fmtInt(sel.f.a), unit: 'ft' },
                { label: 'Position jumps', value: sel.f.jumps ?? 0, tone: (sel.f.jumps ?? 0) > 0 ? 'bad' : 'ok', hint: 'Consecutive reports implying > 0.6 km/s — a spoofing signature' },
              ]}
            />
            {(sel.f.jumps ?? 0) > 0 && (
              <Callout tone="bad" icon={<ShieldAlert size={13} />} title="Spoofing signature detected">
                This aircraft reported {sel.f.jumps} position{(sel.f.jumps ?? 0) > 1 ? 's' : ''} that would require faster-than-physically-possible travel. Those points were removed from the trail — a classic sign of GNSS spoofing rather than simple jamming.
              </Callout>
            )}
            <Section title="Altitude profile (snapshot window)">
              <div className="h-[160px]">
                <EChart
                  option={{
                    grid: { left: 48, right: 10, top: 10, bottom: 24 },
                    tooltip: { trigger: 'axis', valueFormatter: (v: number) => `${v.toLocaleString()} ft` },
                    xAxis: { type: 'category', data: sel.f.p.map((q) => `12:${String(Math.floor(q[3] / 60)).padStart(2, '0')}`), axisLabel: { fontSize: 10 } },
                    yAxis: { type: 'value', axisLabel: { fontSize: 10 } },
                    series: [{ type: 'line', data: sel.f.p.map((q) => q[2]), smooth: true, showSymbol: true, symbolSize: 4, lineStyle: { color: '#ffb648', width: 2 }, itemStyle: { color: '#ffb648' }, areaStyle: { color: 'rgba(255,182,72,0.15)' } }],
                  }}
                />
              </div>
            </Section>
            <KV
              rows={[
                ['First position', fmtLatLon(sel.f.p[0][1], sel.f.p[0][0])],
                ['Last position', fmtLatLon(sel.f.p[sel.f.p.length - 1][1], sel.f.p[sel.f.p.length - 1][0])],
                ['Points in sample', String(sel.f.p.length)],
                ['Source', 'Wingbits via Snowflake Marketplace'],
              ]}
            />
            <button
              onClick={() => {
                const q = sel.f.p[Math.floor(sel.f.p.length / 2)];
                setFly(flyTo(q[0], q[1], 6, { pitch: 50 }));
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-iri-500/20 py-2 text-[12px] font-medium text-iri-200 hover:bg-iri-500/30"
            >
              <Crosshair size={13} /> Fly to this flight
            </button>
          </>
        )}
      </DetailPanel>
    </div>
  );
}
