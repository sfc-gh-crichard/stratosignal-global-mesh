import { useMemo, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { DollarSign, Users, Cpu, TrendingUp, Percent, Satellite, Handshake, Rocket, Newspaper } from 'lucide-react';
import { Kpi, Panel, Segmented } from '@/ui/kit';
import { EChart } from '@/ui/EChart';
import { DetailPanel, Pill, MetricGrid, Callout, KV } from '@/ui/DetailPanel';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';
import { useMesh } from '@/mesh/meshStore';
import { DashboardStudio, ExecViewSwitch } from '@/mesh/DashboardStudio';

// FICTIONAL figures for the demo company StratoSignal; not the results of any real company.
const LINES = [
  { id: 'vd', name: 'Commercial voice & data', q3: 36.0, py: 37.1, color: '#4cc9ff', note: 'Satellite phones, push-to-talk and data services. Subscribers 246K at $53 ARPU.' },
  { id: 'iot', name: 'Commercial IoT data', q3: 30.2, py: 29.0, color: '#23e5c8', note: 'Short-burst messaging for asset tracking, maritime, heavy equipment and consumer messengers. 1.341M subscribers at $8.39 ARPU.' },
  { id: 'bb', name: 'Broadband', q3: 7.3, py: 8.1, color: '#9d7bff', note: 'StratoSignal Stratus terminals on ships, aircraft and land vehicles. 9.9K subscribers at $271 ARPU.' },
  { id: 'hp', name: 'Hosted payload & other', q3: 25.7, py: 11.6, color: '#ffd36b', note: 'Includes AeroTrace (consolidated after the Jul 2, 2026 close) and PNT services — the fastest-growing line, +121% YoY.' },
  { id: 'gov', name: 'Government service', q3: 17.1, py: 16.7, color: '#ff8a3d', note: 'U.S. government GMSS contract (fixed price), 75K subscribers.' },
  { id: 'eq', name: 'Subscriber equipment', q3: 11.8, py: 13.3, color: '#8aa0c4', note: 'Handsets, terminals and modules (including the SM-300 tri-mode module).' },
  { id: 'eng', name: 'Engineering & support', q3: 24.3, py: 24.9, color: '#5b8cff', note: 'Primarily U.S. government engineering and support programs.' },
];
const TOTAL_Q3 = 152.4;

const SUBS = [
  { q: 'Q4 2025', v: 1573 },
  { q: 'Q1 2026', v: 1584 },
  { q: 'Q2 2026', v: 1629 },
  { q: 'Q3 2026', v: 1672 },
];
const SUB_MIX = [
  { name: 'Commercial IoT', v: 1341, arpu: 8.39, color: '#23e5c8' },
  { name: 'Voice & data', v: 246, arpu: 53, color: '#4cc9ff' },
  { name: 'Government', v: 75, arpu: null, color: '#ff8a3d' },
  { name: 'Broadband', v: 9.9, arpu: 271, color: '#9d7bff' },
];
const QREV = [
  { q: 'Q1 2026', v: 135.8 },
  { q: 'Q2 2026', v: 139.6 },
  { q: 'Q3 2026', v: 152.4 },
];

const TIMELINE: { d: string; t: string; big?: boolean; detail: string }[] = [
  { d: 'May 2025', t: 'Roaming-hub D2D', detail: 'Roaming-hub partnership to bring StratoSignal direct-to-device connectivity to mobile operators.' },
  { d: 'Sep 2025', t: 'Carrier NTN', detail: 'A European carrier integrates StratoSignal StratoDirect into its network.' },
  { d: 'Oct 2025', t: 'PNT ASIC unveiled', detail: 'StratoSignal PNT ASIC announced; U.S. DOT complementary-PNT contract.' },
  { d: 'Nov 2025', t: 'Global IoT operator', detail: 'Global IoT operator partnership for StratoDirect.' },
  { d: 'Jan 2026', t: 'NTN on-air', detail: 'First on-air StratoDirect message: "To StratoSignal and Beyond".' },
  { d: 'May 14 2026', t: 'AeroTrace deal', big: true, detail: 'StratoSignal agrees to acquire full ownership of AeroTrace, the space-based ADS-B provider.' },
  { d: 'Jun 29 2026', t: 'Apogee Launch deal', big: true, detail: 'Apogee Launch agrees to acquire StratoSignal: $17.00 cash + APGE stock per share (collar $42.00–$70.00), ~$5.0B enterprise value.' },
  { d: 'Jul 2 2026', t: 'AeroTrace closed', big: true, detail: 'AeroTrace acquisition closes — ~190,000 flights tracked per day.' },
  { d: 'Jul 14 2026', t: 'PNT ASIC GA', detail: '8×8 mm StratoSignal PNT ASIC commercially available; 150+ organizations interested.' },
  { d: 'Sep 10 2026', t: 'Carrier + OEM voice', detail: 'Voice message over StratoDirect demonstrated with a European carrier and an automaker.' },
  { d: 'Sep 24 2026', t: 'Stockholders approve', big: true, detail: 'StratoSignal stockholders approve the Apogee Launch merger (99.6% of votes cast).' },
  { d: 'Oct 20 2026', t: 'Q3 results', detail: 'Q3 2026 revenue $152.4M (+8%), 1.672M billable subscribers.' },
  { d: 'mid-2027', t: 'Expected close', big: true, detail: 'Closing expected mid-2027, pending regulatory approvals.' },
];

const NEWS = [
  'Q3 2026 revenue $152.4M, +8% YoY',
  'Hosted payload & other +121% after AeroTrace consolidation',
  '1.341M commercial IoT subscribers, +9%',
  'Stockholders approve Apogee Launch merger — 99.6% of votes cast',
  'StratoSignal PNT ASIC commercially available since Jul 14, 2026',
  'StratoDirect: third-party NB-IoT chipsets announced Oct 14',
  'FY2025 OEBITDA $307.1M — 57% margin',
];

type Detail = { title: string; subtitle?: string; tone?: 'info' | 'ok' | 'warn' | 'gold' | 'violet'; body: ReactNode } | null;

export default function ExecTab() {
  const [detail, setDetail] = useState<Detail>(null);
  const [cmp, setCmp] = useState<'yoy' | 'mix'>('yoy');
  const execView = useMesh((s) => s.execView);

  const lineDetail = (id: string) => {
    const l = LINES.find((x) => x.id === id)!;
    const yoy = (100 * (l.q3 - l.py)) / l.py;
    setDetail({
      title: l.name,
      subtitle: 'Q3 2026 vs Q3 2025 · demo data',
      tone: yoy >= 0 ? 'ok' : 'warn',
      body: (
        <>
          <MetricGrid
            items={[
              { label: 'Q3 2026', value: `$${l.q3.toFixed(1)}M` },
              { label: 'Q3 2025', value: `$${l.py.toFixed(1)}M` },
              { label: 'YoY change', value: `${yoy >= 0 ? '+' : ''}${yoy.toFixed(1)}%`, tone: yoy >= 0 ? 'ok' : 'bad' },
              { label: 'Share of revenue', value: `${((100 * l.q3) / TOTAL_Q3).toFixed(1)}%` },
            ]}
          />
          <p className="text-[12.5px] leading-relaxed text-slate-300">{l.note}</p>
          <div className="h-[150px]">
            <EChart
              option={{
                grid: { left: 40, right: 10, top: 14, bottom: 22 },
                tooltip: { trigger: 'axis', valueFormatter: (v: number) => `$${v}M` },
                xAxis: { type: 'category', data: ['Q3 2025', 'Q3 2026'] },
                yAxis: { type: 'value' },
                series: [{ type: 'bar', barWidth: 36, data: [l.py, l.q3], itemStyle: { color: l.color, borderRadius: [6, 6, 0, 0] }, label: { show: true, position: 'top', color: '#fff', formatter: '${c}M' } }],
              }}
            />
          </div>
          <div className="text-[11px] text-slate-500">Source: fictional StratoSignal Q3 2026 results (demo data).</div>
        </>
      ),
    });
  };

  const yoyOption = useMemo(
    () => ({
      grid: { left: 160, right: 70, top: 26, bottom: 10 },
      legend: { top: 0, right: 0, data: ['Q3 2025', 'Q3 2026'] },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (ps: { name: string; value: number; seriesName: string; dataIndex: number }[]) => {
          const l = LINES[ps[0].dataIndex];
          const y = (100 * (l.q3 - l.py)) / l.py;
          return `<b>${l.name}</b><br/>Q3 2025: $${l.py}M<br/>Q3 2026: $${l.q3}M<br/>YoY: <b style="color:${y >= 0 ? '#23e5a0' : '#ff4d6a'}">${y >= 0 ? '+' : ''}${y.toFixed(1)}%</b><br/><span style="color:#8fe3ff">Click for detail</span>`;
        },
      },
      xAxis: { type: 'value', axisLabel: { formatter: '${value}M' } },
      yAxis: { type: 'category', inverse: true, data: LINES.map((l) => l.name), axisLabel: { color: '#d4e0f5', fontSize: 11.5 } },
      series: [
        { name: 'Q3 2025', type: 'bar', data: LINES.map((l) => l.py), barWidth: 9, itemStyle: { color: 'rgba(140,160,196,0.45)', borderRadius: 3 } },
        {
          name: 'Q3 2026',
          type: 'bar',
          data: LINES.map((l) => ({ value: l.q3, itemStyle: { color: l.color, borderRadius: 3, shadowBlur: l.id === 'hp' ? 14 : 0, shadowColor: l.color } })),
          barWidth: 9,
          label: {
            show: true,
            position: 'right',
            color: '#fff',
            fontSize: 10.5,
            formatter: (p: { dataIndex: number }) => {
              const l = LINES[p.dataIndex];
              const y = (100 * (l.q3 - l.py)) / l.py;
              return `${y >= 0 ? '+' : ''}${y.toFixed(0)}%`;
            },
          },
        },
      ],
    }),
    [],
  );

  const mixOption = useMemo(
    () => ({
      tooltip: { trigger: 'item', formatter: (p: { name: string; value: number; percent: number }) => `<b>${p.name}</b><br/>$${p.value}M · ${p.percent}% of Q3 revenue<br/><span style="color:#8fe3ff">Click for detail</span>` },
      series: [
        {
          type: 'pie',
          radius: ['52%', '80%'],
          center: ['50%', '52%'],
          itemStyle: { borderColor: '#060c1a', borderWidth: 3, borderRadius: 6 },
          label: { color: '#c8d6ee', fontSize: 10.5, formatter: '{b}\n{d}%' },
          emphasis: { scale: true, scaleSize: 8, label: { fontWeight: 'bold' } },
          data: LINES.map((l) => ({ name: l.name, value: l.q3, id: l.id, itemStyle: { color: l.color } })),
        },
      ],
      graphic: [{ type: 'text', left: 'center', top: '46%', style: { text: `$${TOTAL_Q3}M`, fill: '#fff', font: '600 20px JetBrains Mono Variable' } }, { type: 'text', left: 'center', top: '55%', style: { text: 'Q3 2026 revenue', fill: '#8ea3c8', font: '11px Inter Variable' } }],
    }),
    [],
  );

  const subsOption = useMemo(
    () => ({
      grid: { left: 50, right: 22, top: 30, bottom: 26 },
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => `${v.toLocaleString()}K subscribers` },
      xAxis: { type: 'category', data: SUBS.map((s) => s.q), boundaryGap: false },
      yAxis: { type: 'value', min: 1500, axisLabel: { formatter: (v: number) => `${(v / 1000).toFixed(2)}M` } },
      series: [
        {
          type: 'line',
          data: SUBS.map((s) => s.v),
          smooth: true,
          symbolSize: 9,
          lineStyle: { color: '#23e5c8', width: 3, shadowBlur: 12, shadowColor: '#23e5c8' },
          itemStyle: { color: '#23e5c8', borderColor: '#060c1a', borderWidth: 2 },
          areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: 'rgba(35,229,200,0.35)' }, { offset: 1, color: 'rgba(35,229,200,0)' }] } },
          label: { show: true, position: 'top', color: '#e6efff', fontSize: 10.5, formatter: (p: { value: number }) => `${(p.value / 1000).toFixed(3)}M` },
        },
      ],
    }),
    [],
  );

  const arpuOption = useMemo(
    () => ({
      grid: { left: 90, right: 50, top: 8, bottom: 8 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `$${v}/month` },
      xAxis: { type: 'log', show: false },
      yAxis: { type: 'category', inverse: true, data: ['Broadband', 'Voice & data', 'IoT'], axisLabel: { color: '#d4e0f5' } },
      series: [
        {
          type: 'bar',
          barWidth: 14,
          data: [
            { value: 271, itemStyle: { color: '#9d7bff', borderRadius: 4 } },
            { value: 53, itemStyle: { color: '#4cc9ff', borderRadius: 4 } },
            { value: 8.39, itemStyle: { color: '#23e5c8', borderRadius: 4 } },
          ],
          label: { show: true, position: 'right', color: '#fff', formatter: '${c}' },
        },
      ],
    }),
    [],
  );

  const qrevOption = useMemo(
    () => ({
      grid: { left: 46, right: 14, top: 20, bottom: 24 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `$${v}M` },
      xAxis: { type: 'category', data: QREV.map((q) => q.q) },
      yAxis: { type: 'value', min: 90, axisLabel: { formatter: '${value}M' } },
      series: [
        {
          type: 'bar',
          barWidth: 34,
          data: QREV.map((q, i) => ({ value: q.v, itemStyle: { borderRadius: [6, 6, 0, 0], color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: i === 2 ? '#8fe3ff' : '#4c7dc0' }, { offset: 1, color: i === 2 ? '#1167e8' : '#1d3765' }] } } })),
          label: { show: true, position: 'top', color: '#fff', formatter: '${c}M' },
        },
      ],
    }),
    [],
  );

  if (execView === 'studio') return <DashboardStudio />;

  return (
    <div className="absolute inset-0 overflow-y-auto overflow-x-hidden">
      <div className="pointer-events-none fixed inset-0 grid-bg opacity-60" />
      <div className="pointer-events-none absolute -left-40 top-20 h-[500px] w-[500px] rounded-full bg-iri-600/20 blur-[120px]" />
      <div className="pointer-events-none absolute right-0 top-[40%] h-[420px] w-[420px] rounded-full bg-violet/15 blur-[120px]" />
      <div className="relative mx-auto max-w-[1600px] space-y-4 px-6 pb-16 pt-28">
        <ExecViewSwitch />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {[
            { label: 'Q3 2026 revenue', v: 152.4, f: (v: number) => `$${v.toFixed(1)}M`, sub: '+8% vs Q3 2025', tone: '#4cc9ff', icon: <DollarSign size={11} />, onClick: () => setCmp('mix') },
            { label: 'Billable subscribers', v: 1.672, f: (v: number) => `${v.toFixed(3)}M`, sub: '+6% YoY', tone: '#23e5c8', icon: <Users size={11} /> },
            { label: 'Commercial IoT subs', v: 1341, f: (v: number) => `${Math.round(v).toLocaleString()}K`, sub: '+9% YoY · 80% of base', tone: '#23e5c8', icon: <Cpu size={11} /> },
            { label: 'Q3 OEBITDA', v: 84.1, f: (v: number) => `$${v.toFixed(1)}M`, sub: '55% of revenue', tone: '#9d7bff', icon: <TrendingUp size={11} /> },
            { label: 'FY2025 OEBITDA margin', v: 57, f: (v: number) => `${Math.round(v)}%`, sub: '$307.1M on $540.5M', tone: '#ffd36b', icon: <Percent size={11} /> },
            { label: 'Hosted payload & other', v: 121, f: (v: number) => `+${Math.round(v)}%`, sub: 'YoY — AeroTrace & PNT', tone: '#ffd36b', icon: <Satellite size={11} />, onClick: () => lineDetail('hp') },
          ].map((k) => (
            <Kpi key={k.label} label={k.label} value={k.v} format={k.f} sub={k.sub} tone={k.tone} icon={k.icon} onClick={k.onClick ?? (() => setDetail({ title: k.label, subtitle: 'Demo financials', tone: 'info', body: <KpiExplainer label={k.label} /> }))} />
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
          <Panel
            className="xl:col-span-3"
            title="Revenue by line · Q3 2026"
            right={
              <Segmented
                size="xs"
                value={cmp}
                onChange={setCmp}
                options={[
                  { value: 'yoy', label: 'vs Q3 2025' },
                  { value: 'mix', label: 'Mix' },
                ]}
              />
            }
          >
            <div className="h-[330px]">
              {cmp === 'yoy' ? <EChart option={yoyOption} onClick={(p) => lineDetail(LINES[p.dataIndex].id)} /> : <EChart option={mixOption} onClick={(p) => lineDetail((p.data as { id: string }).id)} />}
            </div>
          </Panel>
          <Panel className="xl:col-span-2" title="Billable subscribers (thousands)">
            <div className="h-[200px]">
              <EChart
                option={subsOption}
                onClick={(p) =>
                  setDetail({
                    title: `${SUBS[p.dataIndex].q} subscribers`,
                    subtitle: 'Billable subscribers, as reported',
                    tone: 'ok',
                    body: <SubsDetail idx={p.dataIndex} />,
                  })
                }
              />
            </div>
            <div className="mt-2 grid grid-cols-4 gap-2">
              {SUB_MIX.map((m) => (
                <button
                  key={m.name}
                  onMouseEnter={() => showTip(<TipBody title={m.name} accent={m.color} rows={[['Subscribers', `${m.v.toLocaleString()}K`], ['Monthly ARPU', m.arpu ? `$${m.arpu}` : 'Fixed-price GMSS'], ['Share', `${((100 * m.v) / 1672).toFixed(1)}%`]]} />)}
                  onMouseLeave={hideTip}
                  onClick={() => setDetail({ title: m.name, subtitle: 'Q3 2026 subscribers & ARPU', tone: 'ok', body: <SubsDetail idx={3} focus={m.name} /> })}
                  className="rounded-lg border border-white/8 bg-white/[0.03] px-2 py-1.5 text-left transition hover:border-white/20"
                >
                  <div className="text-[10px] text-slate-400">{m.name}</div>
                  <div className="mono text-[14px] font-semibold" style={{ color: m.color }}>
                    {m.v >= 100 ? `${(m.v / 1000).toFixed(2)}M` : `${m.v}K`}
                  </div>
                </button>
              ))}
            </div>
          </Panel>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Panel title="2026 quarterly revenue">
            <div className="h-[210px]">
              <EChart
                option={qrevOption}
                onClick={(p) =>
                  setDetail({
                    title: `${QREV[p.dataIndex].q} revenue`,
                    tone: 'info',
                    body: (
                      <>
                        <MetricGrid items={[{ label: 'Revenue', value: `$${QREV[p.dataIndex].v}M` }, { label: 'QoQ', value: p.dataIndex ? `${(((QREV[p.dataIndex].v - QREV[p.dataIndex - 1].v) / QREV[p.dataIndex - 1].v) * 100).toFixed(1)}%` : '—', tone: 'ok' }]} />
                        <p className="text-[12.5px] text-slate-300">Q3 is the first full quarter including AeroTrace after the July 2 close, visible in the hosted payload line.</p>
                      </>
                    ),
                  })
                }
              />
            </div>
          </Panel>
          <Panel title="Monthly ARPU by segment (log scale)">
            <div className="h-[210px]">
              <EChart option={arpuOption} onClick={() => setDetail({ title: 'ARPU by segment', tone: 'violet', body: <SubsDetail idx={3} /> })} />
            </div>
          </Panel>
          <Panel title="Combined company (pending)" right={<Pill tone="gold">Close expected mid-2027</Pill>}>
            <div className="grid grid-cols-2 gap-2">
              {[
                ['Enterprise value', '~$5.0B', 'deal terms'],
                ['Per STSG share', '$17 cash + APGE', 'collar $42.00–$70.00'],
                ['2025 revenue', '~$0.91B', 'APGE $373.1M + STSG $540.5M'],
                ['EV / 2025 OEBITDA', '~16×', 'derived'],
              ].map(([k, v, s]) => (
                <button
                  key={k}
                  onClick={() => setDetail({ title: 'Apogee Launch + StratoSignal', subtitle: 'Pending combination', tone: 'gold', body: <DealDetail /> })}
                  className="rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2 text-left transition hover:border-gold/40"
                >
                  <div className="text-[10.5px] text-slate-400">{k}</div>
                  <div className="mono text-[17px] font-semibold text-gold">{v}</div>
                  <div className="text-[10px] text-slate-500">{s}</div>
                </button>
              ))}
            </div>
            <div className="mt-3 flex items-center gap-2 rounded-lg bg-white/[0.03] px-3 py-2 text-[11.5px] text-slate-300">
              <Rocket size={13} className="text-gold" /> Launch → spacecraft → spectrum → services in one company
            </div>
          </Panel>
        </div>

        <Panel title="Milestones · click any event">
          <div className="relative overflow-x-auto pb-2">
            <div className="relative flex min-w-[1100px] items-start justify-between px-4 pt-6">
              <div className="absolute left-4 right-4 top-[33px] h-[2px] bg-gradient-to-r from-iri-500/40 via-gold/60 to-violet/50" />
              {TIMELINE.map((e, i) => (
                <motion.button
                  key={e.t}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.05 * i }}
                  onClick={() => setDetail({ title: e.t, subtitle: e.d, tone: e.big ? 'gold' : 'info', body: <p className="text-[13px] leading-relaxed text-slate-300">{e.detail}</p> })}
                  onMouseEnter={() => showTip(<TipBody title={e.t} accent={e.big ? '#ffd36b' : '#4cc9ff'} rows={[['Date', e.d]]} foot={e.detail} />)}
                  onMouseLeave={hideTip}
                  className="group relative flex w-[84px] flex-col items-center text-center"
                >
                  <span className={`relative z-10 block rounded-full transition group-hover:scale-125 ${e.big ? 'h-4 w-4 bg-gold shadow-[0_0_14px_#ffd36b]' : 'h-2.5 w-2.5 bg-iri-400'}`} style={{ marginTop: e.big ? 0 : 3 }} />
                  <span className="mono mt-2 text-[9.5px] text-slate-500">{e.d}</span>
                  <span className={`mt-0.5 text-[11px] leading-tight ${e.big ? 'font-semibold text-white' : 'text-slate-300'}`}>{e.t}</span>
                </motion.button>
              ))}
            </div>
          </div>
        </Panel>

        <div className="glass relative overflow-hidden rounded-xl py-2">
          <div className="flex items-center gap-2 px-3">
            <Newspaper size={13} className="shrink-0 text-iri-300" />
            <div className="relative flex-1 overflow-hidden">
              <motion.div className="flex gap-10 whitespace-nowrap text-[12.5px] text-slate-300" animate={{ x: ['0%', '-50%'] }} transition={{ duration: 40, repeat: Infinity, ease: 'linear' }}>
                {[...NEWS, ...NEWS].map((n, i) => (
                  <span key={i} className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-iri-400" />
                    {n}
                  </span>
                ))}
              </motion.div>
            </div>
          </div>
        </div>
        <div className="text-center text-[11px] text-slate-500">All figures are fictional demo data for StratoSignal and Apogee Launch. Combined figures are simple sums or ratios (derived).</div>
      </div>

      <DetailPanel open={!!detail} onClose={() => setDetail(null)} title={detail?.title} subtitle={detail?.subtitle} tone={detail?.tone ?? 'info'}>
        {detail?.body}
      </DetailPanel>
    </div>
  );
}

function SubsDetail({ idx, focus }: { idx: number; focus?: string }) {
  const s = SUBS[idx];
  return (
    <>
      <MetricGrid
        items={[
          { label: 'Billable subscribers', value: `${(s.v / 1000).toFixed(3)}M` },
          { label: 'Change vs prior', value: idx ? `+${(((s.v - SUBS[idx - 1].v) / SUBS[idx - 1].v) * 100).toFixed(1)}%` : '—', tone: 'ok' },
        ]}
      />
      <div className="space-y-1.5">
        {SUB_MIX.map((m) => (
          <div key={m.name} className={`flex items-center justify-between rounded-md px-2.5 py-1.5 text-[12px] ${focus === m.name ? 'bg-white/10' : 'bg-white/[0.03]'}`}>
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full" style={{ background: m.color }} />
              {m.name}
            </span>
            <span className="mono text-slate-200">
              {m.v.toLocaleString()}K · {m.arpu ? `$${m.arpu}/mo` : 'GMSS fixed price'}
            </span>
          </div>
        ))}
      </div>
      <Callout tone="ok" icon={<Cpu size={13} />} title="IoT is the volume engine">
        IoT is 80% of the subscriber base at a low ARPU — which is why StratoDirect (standards-based NB-IoT on the existing constellation) and the SM-300 tri-mode module matter so much for growth.
      </Callout>
      <div className="text-[11px] text-slate-500">Mix and ARPU are Q3 2026 as reported.</div>
    </>
  );
}

function DealDetail() {
  return (
    <>
      <KV
        rows={[
          ['Announced', 'Jun 29, 2026'],
          ['Consideration', '$17.00 cash + APGE stock per STSG share'],
          ['Collar', '$42.00 – $70.00 APGE price'],
          ['Notional value', '$34.00 per share'],
          ['Enterprise value', '~$5.0B'],
          ['Stockholder vote', 'Approved Sep 24, 2026 (99.6%)'],
          ['Financing', 'Fully funded Sep 15, 2026'],
          ['Expected close', 'Mid-2027, pending regulatory approvals'],
        ]}
      />
      <Callout tone="gold" icon={<Handshake size={13} />} title="Why it matters for data">
        Launch telemetry, spacecraft component data, constellation operations and subscriber usage will live in one company — exactly the cross-domain picture this app stitches together.
      </Callout>
    </>
  );
}

function KpiExplainer({ label }: { label: string }) {
  const map: Record<string, string> = {
    'Billable subscribers': '1.672M billable subscribers at the end of Q3 2026, up 6% year over year. Commercial IoT is 1.341M of that.',
    'Commercial IoT subs': '1.341M commercial IoT subscribers (+9%) at $8.39 monthly ARPU — asset trackers, maritime, heavy equipment and consumer satellite messengers.',
    'Q3 OEBITDA': 'Operational EBITDA of $84.1M in Q3 2026 vs $84.7M a year earlier, as transaction and integration costs rose.',
    'FY2025 OEBITDA margin': 'FY2025 operational EBITDA of $307.1M on revenue of $540.5M — a 57% margin.',
  };
  return <p className="text-[13px] leading-relaxed text-slate-300">{map[label] ?? 'Fictional demo figures for Q3 2026.'}</p>;
}
