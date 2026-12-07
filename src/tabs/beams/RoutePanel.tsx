import { useEffect, useMemo, useState } from 'react';
import { simClock } from '@/engines/orbits';
import { routeCoverage, towersAt } from '@/engines/beams';
import { haversineKm } from '@/lib/geo';
import { useDebounced } from '@/lib/useDebounced';
import { Section, MetricGrid, Callout } from '@/ui/DetailPanel';
import { ActionPlan, type PlanItem } from '@/ui/ActionPlan';
import { PresetPicker, Slider } from '@/ui/kit';
import { EChart } from '@/ui/EChart';
import { ROUTES } from './data';
import type { QCtx } from './questions';

/** Q5: availability, gaps and border blocks along a partner route, from real SGP4 passes over one orbital period. */
export function PartnersQ({ ctx }: { ctx: QCtx }) {
  const [rid, setRid] = useState(ROUTES[0].id);
  const route = ROUTES.find((r) => r.id === rid)!;
  const [mask, setMask] = useState(route.mask);
  const dMask = useDebounced(mask, 180);
  const [t0] = useState(() => simClock.t);

  useEffect(() => {
    setMask(route.mask);
    ctx.setSel(null);
    ctx.setSpeed(10);
    ctx.setLayer(rid === 'ala-uru' ? 'borders' : 'geometry');
    const mid = route.pts[Math.floor(route.pts.length / 2)];
    const t = setTimeout(() => ctx.fly(mid[0], mid[1], rid === 'gcy' ? 1.6 : rid === 'ala-uru' ? 1.85 : 2.6), 60);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rid]);

  const cov = useMemo(() => routeCoverage(ctx.data, ctx.grids, route.pts, dMask, t0), [ctx.data, ctx.grids, route, dMask, t0]);
  useEffect(() => {
    ctx.setRoute(cov.rows.map((r) => ({ lat: r.lat, lon: r.lon, avail: r.avail, blocked: r.country?.status === 'banned' })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cov]);
  useEffect(
    () => () => ctx.setRoute(null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const km = useMemo(() => {
    let d = 0;
    return cov.rows.map((r, i) => {
      if (i > 0) d += haversineKm(cov.rows[i - 1].lat, cov.rows[i - 1].lon, r.lat, r.lon);
      return Math.round(d);
    });
  }, [cov]);
  const towers = cov.rows.filter((r) => towersAt(ctx.grids, r.lat, r.lon) > 0).length;
  const blockedRows = cov.rows.filter((r) => r.country?.status === 'banned');
  const blockedName = blockedRows[0]?.country?.name;

  const opt = useMemo(
    () => ({
      grid: { left: 34, right: 30, top: 16, bottom: 24 },
      tooltip: { trigger: 'axis' },
      legend: { top: -4, right: 0, textStyle: { fontSize: 10 }, itemWidth: 8, itemHeight: 8 },
      xAxis: { type: 'category', data: km.map((k) => `${k.toLocaleString()} km`), axisLabel: { fontSize: 9.5, interval: Math.max(0, Math.floor(km.length / 4) - 1) } },
      yAxis: [
        { type: 'value', min: 0, max: 100, axisLabel: { fontSize: 10, formatter: '{value}%' }, splitNumber: 2 },
        { type: 'value', min: 0, axisLabel: { fontSize: 10 }, splitLine: { show: false }, splitNumber: 2 },
      ],
      series: [
        {
          name: 'Available',
          type: 'bar',
          data: cov.rows.map((r) => ({ value: Math.round(r.avail * 1000) / 10, itemStyle: { color: r.country?.status === 'banned' ? '#ff4d6a' : r.avail > 0.98 ? '#23e5a0' : r.avail > 0.85 ? '#ffb648' : '#ff4d6a', borderRadius: 2 } })),
          barCategoryGap: '25%',
        },
        { name: 'Satellites in view', type: 'line', yAxisIndex: 1, data: cov.rows.map((r) => +r.avgSats.toFixed(1)), smooth: true, showSymbol: false, lineStyle: { color: '#4cc9ff', width: 2, shadowColor: '#4cc9ff', shadowBlur: 8 } },
      ],
    }),
    [cov, km],
  );

  const items: PlanItem[] =
    rid === 'ala-uru'
      ? [
          { who: 'Regulatory', title: `Geofence the tracker to go silent at the ${blockedName ?? 'China'} border`, detail: `Coverage is fine, but ${Math.round(cov.blocked * 100)}% of this route is inside a country that bans satellite terminals, so the network refuses registration. A geofence stops retries and the support ticket.` },
          { who: 'Product', title: `Fail over to cellular on the restricted leg (${towers} of ${cov.rows.length} route points have towers)`, detail: 'OpenCelliD (Snowflake Marketplace) shows terrestrial coverage along the highway. A hybrid device keeps reporting.' },
          { who: 'Partners', title: 'Tell the shipper before the truck crosses', detail: 'Set expectations: position reports pause in-country and resume after the border.' },
        ]
      : rid === 'gcy'
        ? [
            { who: 'Partners', title: `At a ${dMask.toFixed(0)}° mask the longest gap is ${cov.gap} minutes: move to the rim or a wide spot`, detail: 'Canyon walls hide the low satellites. Every degree of open sky adds passes; at the 8.2° design mask the gap closes.' },
            { who: 'Product', title: 'Pair voice with SBM store-and-forward', detail: 'Messages queue during a gap and send on the next pass, so the team never loses a check-in.' },
            { who: 'Sales', title: 'Sell the external-antenna kit for base camps', detail: 'An antenna on a mast above the canyon floor recovers most of the sky.' },
          ]
        : [
            { who: 'Partners', title: `Mount the antenna with clear sky down to ${route.mask}°`, detail: `Along this route the network averages ${cov.avgSats.toFixed(1)} satellites in view; blockage from superstructure or fuselage is the main risk, not coverage.` },
            { who: 'Product', title: `Use cellular in port, satellite at sea (${towers} of ${cov.rows.length} points have towers)`, detail: 'Hybrid routing keeps airtime cost down near the coast and saves satellite capacity for open water.' },
            { who: 'Regulatory', title: blockedName ? `Check terminal rules for the ${blockedName} segment` : 'No banned territory on this route', detail: blockedName ? 'Part of the route crosses a country that bans satellite phones; confirm the operating authorization before transit.' : 'Permits only matter if the route changes; the compliance layer flags it live.' },
          ];

  return (
    <>
      <PresetPicker value={rid} onChange={setRid} cols={2} options={ROUTES.map((r) => ({ value: r.id, label: r.name, sub: r.who }))} />
      <Slider label="Elevation mask (sky blocked below)" value={mask} min={8.2} max={40} step={0.2} unit="°" onChange={setMask} color="#4cc9ff" marker={route.mask} format={(v) => v.toFixed(1)} hint="8.2° is StratoSignal's design minimum (open sky); canyons and cities raise it" />
      <MetricGrid
        cols={2}
        items={[
          { label: 'Availability', value: (cov.avail * 100).toFixed(1), unit: '%', tone: cov.avail > 0.98 ? 'ok' : cov.avail > 0.85 ? 'warn' : 'bad' },
          { label: 'Longest gap', value: cov.gap, unit: 'min', tone: cov.gap ? 'warn' : 'ok' },
          { label: 'Satellites in view', value: cov.avgSats.toFixed(1), unit: 'avg', tone: 'info' },
          { label: 'Restricted route', value: Math.round(cov.blocked * 100), unit: '% banned', tone: cov.blocked ? 'bad' : 'ok' },
        ]}
      />
      <Section title="Along the route · next 100 minutes">
        <div className="h-[130px]">
          <EChart option={opt} notMerge />
        </div>
      </Section>
      <Callout tone={cov.blocked ? 'bad' : cov.gap ? 'warn' : 'ok'} title={route.name}>
        {route.note}
      </Callout>
      <ActionPlan headline={cov.blocked ? 'Coverage is not the problem here: the border is.' : cov.gap ? 'The sky, not the network, sets availability here.' : 'Full coverage end to end; antenna placement is the only risk.'} items={items} runKey={`${rid}-${Math.round(dMask)}`} />
    </>
  );
}
