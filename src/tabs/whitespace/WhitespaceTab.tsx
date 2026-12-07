import { useCallback, useMemo, useState } from 'react';
import { H3HexagonLayer } from '@deck.gl/geo-layers';
import type { Layer, PickingInfo } from '@deck.gl/core';
import * as h3 from 'h3-js';
import { RadioTower, Waves, Mountain, DollarSign, Satellite, Crosshair } from 'lucide-react';
import { AnimatedDeckMap, fitGlobeZoom, flyTo, type MapMode, type ViewState } from '@/engines/map/DeckMap';
import { useJson } from '@/lib/data';
import { DetailPanel, Pill, Section, MetricGrid, Callout, KV } from '@/ui/DetailPanel';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';
import { Segmented, Toggle, Loading, Kpi } from '@/ui/kit';
import { MarketplaceCallout, SimBadge } from '@/ui/Sources';
import { EChart } from '@/ui/EChart';
import { fmtCompact, fmtInt, fmtLatLon } from '@/lib/format';
import { rng } from '@/lib/rand';
import { MCC_COUNTRY } from '@/data/mcc';

interface TowerHex {
  h: string;
  n: number;
  g: number;
  u: number;
  l: number;
  r: number;
  mcc: string | null;
  rg: number | null;
}
interface WsCell {
  h: string;
  t: number;
  land: 0 | 1;
  f: number;
  lat: number;
  lon: number;
  demand?: Demand;
}
interface Demand {
  maritime: number;
  iot: number;
  aviation: number;
  devices: number;
  revenue: number;
  score: number;
}
type Radio = 'all' | 'g' | 'u' | 'l' | 'r';
const RADIO_LABEL: Record<Radio, string> = { all: 'All', g: '2G GSM', u: '3G UMTS', l: '4G LTE', r: '5G NR' };
const IOT_ARPU = 8.39;

const INITIAL: ViewState = { longitude: 18, latitude: 18, zoom: fitGlobeZoom() };

function demandFor(c: WsCell, landSet: Set<string>): Demand {
  const r = rng(c.h);
  const ring = h3.gridDisk(c.h, 1);
  const coastal = !c.land && ring.some((x) => landSet.has(x));
  const absLat = Math.abs(c.lat);
  const laneBand = absLat < 55 ? 1 - absLat / 70 : 0.15;
  const maritime = c.land ? 0 : Math.round((coastal ? 380 : 60) * laneBand * (0.4 + r() * 1.2));
  const iot = c.land ? Math.round((absLat > 60 ? 140 : 420) * (0.3 + r() * 1.4)) : Math.round(maritime * 0.6 * r());
  const aviation = c.f;
  const devices = maritime + iot + aviation * 3;
  const revenue = devices * IOT_ARPU * 12;
  return { maritime, iot, aviation, devices, revenue, score: devices };
}

export default function WhitespaceTab() {
  const { data: towers } = useJson<TowerHex[]>('/data/mkt/towers-hex.json');
  const { data: ws } = useJson<{ stats: { totalCells: number; coveredCells: number; landCells: number; landUncovered: number; oceanCells: number; towers: number }; cells: WsCell[] }>('/data/mkt/whitespace-r2.json');
  const [mode, setMode] = useState<MapMode>('globe');
  const [radio, setRadio] = useState<Radio>('all');
  const [withStratoSignal, setWithStratoSignal] = useState(true);
  const [extrude, setExtrude] = useState(false);
  const [sel, setSel] = useState<{ kind: 'ws'; c: WsCell } | { kind: 'tower'; t: TowerHex } | null>(null);
  const [fly, setFly] = useState<ViewState | null>(null);

  const cells = useMemo(() => {
    if (!ws) return null;
    const landSet = new Set(ws.cells.filter((c) => c.land).map((c) => c.h));
    const out = ws.cells.filter((c) => c.t === 0);
    for (const c of out) c.demand = demandFor(c, landSet);
    return out;
  }, [ws]);
  const covered = useMemo(() => ws?.cells.filter((c) => c.t > 0) ?? [], [ws]);
  const maxDemand = useMemo(() => Math.max(1, ...(cells ?? []).map((c) => c.demand!.score)), [cells]);
  const top = useMemo(() => [...(cells ?? [])].sort((a, b) => b.demand!.score - a.demand!.score).slice(0, 8), [cells]);
  const totals = useMemo(() => {
    if (!cells) return { devices: 0, revenue: 0 };
    return { devices: cells.reduce((s, c) => s + c.demand!.devices, 0), revenue: cells.reduce((s, c) => s + c.demand!.revenue, 0) };
  }, [cells]);

  const towerCount = useCallback((t: TowerHex) => (radio === 'all' ? t.n : t[radio]), [radio]);

  const build = useCallback(
    (time: number) => {
      if (!towers || !cells) return [] as Layer[];
      const layers: Layer[] = [];
      if (withStratoSignal) {
        layers.push(
          new H3HexagonLayer<WsCell>({
            id: 'whitespace',
            data: cells,
            getHexagon: (d) => d.h,
            getFillColor: (d) => {
              const k = Math.sqrt(d.demand!.score / maxDemand);
              const wave = 0.75 + 0.25 * Math.sin(time * 1.6 - d.lon / 14);
              return d.land ? [157, 123, 255, Math.round((50 + k * 170) * wave)] : [31, 110, 230, Math.round((28 + k * 150) * wave)];
            },
            getLineColor: (d) => (d.land ? [190, 160, 255, 90] : [76, 160, 255, 45]),
            lineWidthMinPixels: 0.5,
            stroked: true,
            extruded: false,
            pickable: true,
            autoHighlight: true,
            highlightColor: [255, 255, 255, 80],
            onHover: (i: PickingInfo<WsCell>) => {
              const c = i.object;
              if (!c) return hideTip();
              showTip(
                <TipBody
                  title={c.land ? 'Land whitespace' : 'Ocean whitespace'}
                  accent={c.land ? '#9d7bff' : '#1fa2ff'}
                  rows={[
                    ['Terrestrial towers', '0 (OpenCelliD)'],
                    ['Area', `${fmtInt(h3.cellArea(c.h, 'km2'))} km²`],
                    ['Flights seen', fmtInt(c.f)],
                    ['Est. devices', fmtInt(c.demand!.devices)],
                  ]}
                  foot="StratoSignal covers it — click for opportunity"
                />,
              );
            },
            onClick: (i: PickingInfo<WsCell>) => i.object && setSel({ kind: 'ws', c: i.object }),
            updateTriggers: { getFillColor: [time, maxDemand] },
          }),
        );
      }
      layers.push(
        new H3HexagonLayer<TowerHex>({
          id: 'towers',
          data: towers.filter((t) => towerCount(t) > 0),
          getHexagon: (d) => d.h,
          getFillColor: (d) => {
            const k = Math.min(1, Math.log10(towerCount(d) + 1) / 4);
            return [Math.round(40 + 180 * k), Math.round(180 + 70 * k), 255, Math.round(110 + 140 * k)];
          },
          getElevation: (d) => Math.log10(towerCount(d) + 1) * 60000,
          extruded: extrude,
          stroked: false,
          pickable: true,
          autoHighlight: true,
          highlightColor: [255, 255, 255, 120],
          onHover: (i: PickingInfo<TowerHex>) => {
            const t = i.object;
            if (!t) return hideTip();
            showTip(
              <TipBody
                title={MCC_COUNTRY[t.mcc ?? ''] ?? `MCC ${t.mcc}`}
                accent="#4cc9ff"
                rows={[
                  ['Cell towers', fmtInt(t.n)],
                  ['4G / 5G', `${fmtInt(t.l)} / ${fmtInt(t.r)}`],
                  ['2G / 3G', `${fmtInt(t.g)} / ${fmtInt(t.u)}`],
                  ['Median range', t.rg ? `${(t.rg / 1000).toFixed(1)} km` : '—'],
                ]}
                foot="Terrestrial coverage (OpenCelliD)"
              />,
            );
          },
          onClick: (i: PickingInfo<TowerHex>) => i.object && setSel({ kind: 'tower', t: i.object }),
          updateTriggers: { getFillColor: [radio], getElevation: [radio] },
        }),
      );
      return layers;
    },
    [towers, cells, withStratoSignal, extrude, radio, towerCount, maxDemand],
  );

  const radioOption = useMemo(
    () => ({
      tooltip: { trigger: 'item', formatter: (p: { name: string; value: number; percent: number }) => `<b>${p.name}</b><br/>${p.value.toLocaleString()} towers (${p.percent}%)<br/><span style="color:#8fe3ff">Click to filter the map</span>` },
      series: [
        {
          type: 'pie',
          radius: ['55%', '85%'],
          itemStyle: { borderColor: '#08101f', borderWidth: 2, borderRadius: 4 },
          label: { show: false },
          emphasis: { scale: true, scaleSize: 6 },
          data: [
            { name: '4G LTE', value: 3478553, id: 'l', itemStyle: { color: '#4cc9ff' } },
            { name: '2G GSM', value: 1030804, id: 'g', itemStyle: { color: '#9d7bff' } },
            { name: '3G UMTS', value: 520522, id: 'u', itemStyle: { color: '#23e5c8' } },
            { name: '5G NR', value: 227074, id: 'r', itemStyle: { color: '#ffd36b' } },
          ],
        },
      ],
    }),
    [],
  );

  if (!towers || !ws || !cells) return <Loading label="Loading OpenCelliD towers from the Marketplace snapshot" />;
  const s = ws.stats;
  const nearestCovered = (c: WsCell) => {
    let best = Infinity;
    for (const k of covered) {
      const d = Math.hypot((k.lat - c.lat) * 111, (k.lon - c.lon) * 111 * Math.cos((c.lat * Math.PI) / 180));
      if (d < best) best = d;
    }
    return best;
  };

  return (
    <div className="absolute inset-0">
      <AnimatedDeckMap build={build} mode={mode} initial={INITIAL} fly={fly} loop={{ start: 0, end: 1e6, speed: 1 }} onClickEmpty={() => setSel(null)} spin={mode === 'globe' ? 3 : 0} />

      <div className="pointer-events-none absolute bottom-5 left-5 top-28 z-20 flex w-[330px] flex-col gap-3">
        <div className="pointer-events-auto">
          <MarketplaceCallout ids={['opencellid']} compact />
        </div>
        <div className="pointer-events-auto grid grid-cols-2 gap-2">
          <Kpi label="Cell towers (real)" value={s.towers} format={(v) => fmtCompact(v, 2)} sub="190 countries" tone="#4cc9ff" icon={<RadioTower size={11} />} />
          <Kpi label="Earth with zero towers" value={(100 * (s.totalCells - s.coveredCells)) / s.totalCells} format={(v) => `${v.toFixed(1)}%`} sub="of H3 res-2 cells" tone="#9d7bff" />
          <Kpi label="Land with zero towers" value={(100 * s.landUncovered) / s.landCells} format={(v) => `${v.toFixed(1)}%`} sub={`${fmtInt(s.landUncovered)} of ${fmtInt(s.landCells)} land cells`} tone="#9d7bff" icon={<Mountain size={11} />} />
          <Kpi label="Addressable opportunity" value={totals.revenue} format={(v) => `$${fmtCompact(v, 1)}`} sub={<span className="flex items-center gap-1">/yr at IoT ARPU <SimBadge /></span>} tone="#23e5a0" icon={<DollarSign size={11} />} />
        </div>
        <div className="glass pointer-events-auto rounded-xl p-3">
          <div className="flex items-center justify-between">
            <Segmented
              size="xs"
              value={withStratoSignal ? 'iri' : 'terr'}
              onChange={(v) => setWithStratoSignal(v === 'iri')}
              options={[
                { value: 'terr', label: 'Terrestrial only' },
                { value: 'iri', label: '+ StratoSignal' },
              ]}
            />
            <Segmented
              size="xs"
              value={mode}
              onChange={(m) => {
                setMode(m);
                setFly(m === 'globe' ? { longitude: 18, latitude: 18, zoom: fitGlobeZoom() } : flyTo(15, 20, 1.6));
              }}
              options={[
                { value: 'globe', label: 'Globe' },
                { value: 'flat', label: 'Flat' },
              ]}
            />
          </div>
          <div className="mt-2.5 flex items-center gap-2">
            <div className="h-[104px] w-[104px] shrink-0">
              <EChart option={radioOption} onClick={(p) => setRadio(((p.data as { id?: Radio })?.id ?? 'all') === radio ? 'all' : ((p.data as { id: Radio }).id as Radio))} />
            </div>
            <div className="flex-1 space-y-1 text-[11.5px]">
              {(['all', 'l', 'g', 'u', 'r'] as Radio[]).map((k) => (
                <button key={k} onClick={() => setRadio(k)} className={`block w-full rounded px-2 py-0.5 text-left ${radio === k ? 'bg-iri-500/20 text-iri-200' : 'text-slate-400 hover:text-slate-200'}`}>
                  {RADIO_LABEL[k]}
                </button>
              ))}
            </div>
          </div>
          <Toggle on={extrude} onChange={setExtrude} label="Extrude tower density" />
        </div>
        <div className="glass pointer-events-auto min-h-0 flex-1 overflow-y-auto rounded-xl p-3">
          <div className="label mb-1.5 flex items-center gap-1.5">
            Top whitespace opportunities <SimBadge />
          </div>
          {top.map((c, i) => (
            <button
              key={c.h}
              onClick={() => {
                setSel({ kind: 'ws', c });
                setFly(flyTo(c.lon, c.lat, mode === 'globe' ? 2.6 : 4));
              }}
              className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[12px] hover:bg-white/5"
            >
              <span className="flex items-center gap-2 text-slate-200">
                <span className="mono w-4 text-slate-500">{i + 1}</span>
                {c.land ? <Mountain size={12} className="text-violet" /> : <Waves size={12} className="text-iri-400" />}
                {fmtLatLon(c.lat, c.lon)}
              </span>
              <span className="mono text-ok">${fmtCompact(c.demand!.revenue)}</span>
            </button>
          ))}
        </div>
      </div>

      <DetailPanel
        open={sel?.kind === 'ws'}
        onClose={() => setSel(null)}
        tone="violet"
        title={sel?.kind === 'ws' ? `${sel.c.land ? 'Land' : 'Ocean'} whitespace · ${fmtLatLon(sel.c.lat, sel.c.lon)}` : ''}
        subtitle={sel?.kind === 'ws' ? `H3 cell ${sel.c.h} · ${fmtInt(h3.cellArea(sel.c.h, 'km2'))} km²` : ''}
        badge={<Pill tone="violet" pulse>No terrestrial towers · StratoSignal covers 100%</Pill>}
      >
        {sel?.kind === 'ws' && (
          <>
            <MetricGrid
              items={[
                { label: 'Towers in cell', value: '0', tone: 'bad' },
                { label: 'Nearest coverage', value: fmtInt(nearestCovered(sel.c)), unit: 'km' },
                { label: 'Flights observed', value: fmtInt(sel.c.f), hint: 'Real — Wingbits ADS-B' },
                { label: 'Est. opportunity', value: `$${fmtCompact(sel.c.demand!.revenue)}`, unit: '/yr', tone: 'ok' },
              ]}
            />
            <Section title={<span className="flex items-center gap-1.5">Addressable devices (model) <SimBadge /></span>}>
              <div className="h-[150px]">
                <EChart
                  option={{
                    grid: { left: 80, right: 40, top: 6, bottom: 6 },
                    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `${v.toLocaleString()} devices` },
                    xAxis: { type: 'value', show: false },
                    yAxis: { type: 'category', inverse: true, data: ['Maritime', 'IoT / assets', 'Aviation'], axisLabel: { color: '#c8d6ee' } },
                    series: [
                      {
                        type: 'bar',
                        barWidth: 14,
                        label: { show: true, position: 'right', color: '#fff', fontSize: 11 },
                        data: [
                          { value: sel.c.demand!.maritime, itemStyle: { color: '#1fa2ff', borderRadius: 4 } },
                          { value: sel.c.demand!.iot, itemStyle: { color: '#9d7bff', borderRadius: 4 } },
                          { value: sel.c.demand!.aviation * 3, itemStyle: { color: '#ffd36b', borderRadius: 4 } },
                        ],
                      },
                    ],
                  }}
                />
              </div>
            </Section>
            <Callout tone="info" icon={<Satellite size={13} />} title="StratoDirect roaming pitch">
              A mobile operator's customers lose service here. With StratoSignal StratoDirect (3GPP Rel-19 NB-IoT on the existing 66 satellites), the same SIM can roam onto StratoSignal — no new constellation, no new antenna. Partners already integrating: Deutsche Telekom, Vodafone IoT, Syniverse.
            </Callout>
            <KV
              rows={[
                ['Terrestrial data', 'OpenCelliD via Snowflake Marketplace'],
                ['Air traffic', 'Wingbits via Snowflake Marketplace'],
                ['Device & revenue model', `Simulated · $${IOT_ARPU}/mo IoT ARPU (Q3 2026)`],
              ]}
            />
            <button onClick={() => setFly(flyTo(sel.c.lon, sel.c.lat, 4.2))} className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-iri-500/20 py-2 text-[12px] font-medium text-iri-200 hover:bg-iri-500/30">
              <Crosshair size={13} /> Zoom in
            </button>
          </>
        )}
      </DetailPanel>

      <DetailPanel
        open={sel?.kind === 'tower'}
        onClose={() => setSel(null)}
        tone="info"
        title={sel?.kind === 'tower' ? MCC_COUNTRY[sel.t.mcc ?? ''] ?? `Mobile country code ${sel.t.mcc}` : ''}
        subtitle={sel?.kind === 'tower' ? `H3 cell ${sel.t.h} · ${fmtLatLon(...h3.cellToLatLng(sel.t.h))}` : ''}
        badge={<Pill tone="info">Terrestrial coverage · OpenCelliD</Pill>}
      >
        {sel?.kind === 'tower' && (
          <>
            <MetricGrid
              items={[
                { label: 'Cell towers', value: fmtInt(sel.t.n) },
                { label: 'Median cell range', value: sel.t.rg ? (sel.t.rg / 1000).toFixed(1) : '—', unit: 'km' },
              ]}
            />
            <Section title="Radio technology mix">
              <div className="h-[150px]">
                <EChart
                  option={{
                    tooltip: { trigger: 'item', formatter: '{b}: {c} towers ({d}%)' },
                    series: [
                      {
                        type: 'pie',
                        radius: ['50%', '80%'],
                        label: { color: '#c8d6ee', fontSize: 10.5 },
                        itemStyle: { borderColor: '#08101f', borderWidth: 2 },
                        data: [
                          { name: '4G LTE', value: sel.t.l, itemStyle: { color: '#4cc9ff' } },
                          { name: '2G GSM', value: sel.t.g, itemStyle: { color: '#9d7bff' } },
                          { name: '3G UMTS', value: sel.t.u, itemStyle: { color: '#23e5c8' } },
                          { name: '5G NR', value: sel.t.r, itemStyle: { color: '#ffd36b' } },
                        ].filter((d) => d.value > 0),
                      },
                    ],
                  }}
                />
              </div>
            </Section>
            <Callout tone="ok" icon={<RadioTower size={13} />} title="Covered — but not resilient">
              Terrestrial towers fail in hurricanes, wildfires and power outages. StratoSignal is the complement "where they can't and when they don't" — see <b>When the Grid Goes Dark</b>.
            </Callout>
          </>
        )}
      </DetailPanel>
    </div>
  );
}
