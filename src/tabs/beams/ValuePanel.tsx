import { useMemo } from 'react';
import { ArrowRight, HelpCircle, Lock, Scale } from 'lucide-react';
import { DetailPanel, Pill, Section, MetricGrid, Callout } from '@/ui/DetailPanel';
import { EChart } from '@/ui/EChart';
import { FIN } from './data';
import { QUESTIONS, type QId } from './questions';

const LEVERS: { q: QId; title: string; value: string; note: string }[] = [
  { q: 'fault', title: 'Find and fix faults faster', value: '60–80% lower MTTD / MTTR', note: 'Vendor benchmark for network digital twins, not an StratoSignal figure.' },
  { q: 'capacity', title: 'Sell idle beams, protect hot ones', value: 'IoT +11% YoY', note: 'IoT is the fastest-growing line; StratoDirect adds devices on the same beams.' },
  { q: 'interference', title: 'Turn jamming into PNT revenue', value: '$100M+ by 2030', note: 'StratoSignal PNT target; every jammed corridor is a sales lead.' },
  { q: 'regulatory', title: 'Defend spectrum and stay compliant', value: '8.725 MHz protected', note: 'BDMSS filings, the Ligado/AST adjacent band ($550M) and WRC-27.' },
  { q: 'partners', title: 'Give 500+ partners a straight answer', value: 'Fewer escalations', note: 'Route-level coverage, gaps and border rules in a sanitized view.' },
];

const FOLLOW_UPS = [
  { q: 'Who is the day-one user?', a: 'SNOC engineers, capacity planners, regulatory, or partner support: it decides which layer leads.' },
  { q: 'Live or predictive first?', a: 'Live beam state answers today’s tickets; predictive (eclipse, load, handovers) prevents tomorrow’s.' },
  { q: 'One view across services?', a: 'Voice, SBM, Stratus, PNT, AeroTrace and StratoDirect share the same beams; do they want one model or one per product?' },
  { q: 'What is the path to automation?', a: 'From dashboards, to recommended actions (like the cards here), to closed-loop control such as un-blanking.' },
];

export function ValuePanel({ open, onClose, onAsk, partner }: { open: boolean; onClose: () => void; onAsk: (q: QId) => void; partner: boolean }) {
  const q4 = useMemo(
    () => ({
      grid: { left: 92, right: 92, top: 6, bottom: 6 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `$${v}M` },
      xAxis: { type: 'value', show: false },
      yAxis: { type: 'category', inverse: true, data: FIN.q4.map((s) => s.seg), axisLabel: { fontSize: 11, color: '#cfe0ff' } },
      series: [
        {
          type: 'bar',
          barWidth: 12,
          data: FIN.q4.map((s) => ({
            value: s.v,
            itemStyle: {
              borderRadius: [0, 6, 6, 0],
              color: s.seg === 'IoT' ? { type: 'linear', x: 0, y: 0, x2: 1, y2: 0, colorStops: [{ offset: 0, color: '#23e5a055' }, { offset: 1, color: '#23e5a0' }] } : { type: 'linear', x: 0, y: 0, x2: 1, y2: 0, colorStops: [{ offset: 0, color: '#4cc9ff33' }, { offset: 1, color: '#4cc9ffbb' }] },
              shadowColor: s.seg === 'IoT' ? '#23e5a0' : 'transparent',
              shadowBlur: 14,
            },
            label: { show: true, position: 'right', color: s.yoy >= 0 ? '#23e5a0' : '#ff8a9c', fontSize: 10.5, formatter: `$${s.v}M  ${s.yoy >= 0 ? '+' : ''}${s.yoy}%` },
          })),
        },
      ],
    }),
    [],
  );
  const dep = useMemo(
    () => ({
      grid: { left: 40, right: 12, top: 22, bottom: 22 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => `$${v}M / yr` },
      xAxis: { type: 'category', data: ['12.5-year life', '17.5-year life'], axisLabel: { fontSize: 10.5 } },
      yAxis: { type: 'value', axisLabel: { fontSize: 10, formatter: '${value}M' }, splitNumber: 3 },
      series: [
        {
          type: 'bar',
          barWidth: 42,
          data: [
            { value: FIN.dep.short, itemStyle: { color: 'rgba(140,160,196,0.5)', borderRadius: [6, 6, 0, 0] } },
            { value: FIN.dep.long, itemStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: '#ffd36b' }, { offset: 1, color: '#ffd36b44' }] }, borderRadius: [6, 6, 0, 0], shadowColor: '#ffd36b', shadowBlur: 14 } },
          ],
          label: { show: true, position: 'top', color: '#fff', fontSize: 11, formatter: '${c}M' },
        },
      ],
    }),
    [],
  );
  return (
    <DetailPanel open={open} onClose={onClose} width={440} tone="gold" title="Why beam visibility matters" subtitle="The business case from the brief: what each investigation is worth" badge={<Pill tone="gold">Business value</Pill>}>
      <MetricGrid
        items={[
          { label: 'FY25 revenue', value: `$${FIN.revenue}M`, tone: 'info' },
          { label: 'OEBITDA margin', value: `${FIN.margin}%`, unit: `$${FIN.oebitda}M`, tone: 'ok' },
          { label: 'Subscribers', value: `${FIN.subs.toFixed(2)}M`, tone: 'violet' },
          { label: 'NPV estimate', value: `$${FIN.npv}M`, unit: 'per the brief', tone: 'gold' },
        ]}
      />
      <Section title="Q4 2025 service revenue · every line rides the same beams">
        <div className="h-[150px]">
          <EChart option={q4} />
        </div>
      </Section>
      <Section title="Life extension: depreciation per year">
        <div className="h-[150px]">
          <EChart option={dep} />
        </div>
        <div className="text-[11px] text-slate-400">
          Beam-level health evidence supports a 17.5-year useful life: <b className="text-gold">−$68.6M a year</b> in depreciation (−28.6%).
        </div>
      </Section>
      <Section title="Five value levers · click to see it on the globe">
        <div className="space-y-1.5">
          {LEVERS.map((l) => {
            const def = QUESTIONS.find((x) => x.id === l.q)!;
            const locked = partner && !def.partner;
            return (
              <button key={l.q} disabled={locked} onClick={() => onAsk(l.q)} className="group flex w-full items-start gap-2 rounded-lg bg-white/[0.03] px-2.5 py-2 text-left hover:bg-white/[0.07] disabled:opacity-40">
                <span className="mono mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10px] font-bold" style={{ background: `${def.color}22`, color: def.color }}>
                  {def.n}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-slate-100">{l.title}</span>
                    <span className="mono shrink-0 text-[10.5px] font-semibold" style={{ color: def.color }}>
                      {l.value}
                    </span>
                  </span>
                  <span className="block text-[10.5px] leading-snug text-slate-400">{l.note}</span>
                </span>
                {locked ? <Lock size={11} className="mt-1 text-slate-500" /> : <ArrowRight size={12} className="mt-1 text-slate-500 transition group-hover:translate-x-0.5" />}
              </button>
            );
          })}
        </div>
      </Section>
      <Callout tone="warn" icon={<Scale size={13} />} title="Honest trade-offs">
        The current fleet cannot steer beams, so fixes are blanking, power and routing choices. Fusing telemetry, traffic, RF and regulatory data is the hard part. And the full twin is sensitive, so partners get a sanitized view.
      </Callout>
      <Section title="Four questions to ask StratoSignal">
        <div className="space-y-1.5">
          {FOLLOW_UPS.map((f) => (
            <div key={f.q} className="rounded-lg border border-white/8 bg-white/[0.02] px-2.5 py-2">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-white">
                <HelpCircle size={12} className="text-iri-300" /> {f.q}
              </div>
              <div className="mt-0.5 text-[11px] leading-snug text-slate-400">{f.a}</div>
            </div>
          ))}
        </div>
      </Section>
      <div className="text-[10.5px] text-slate-500">Financials are fictional demo figures. NPV and MTTD/MTTR are the brief’s estimates and benchmarks.</div>
    </DetailPanel>
  );
}
