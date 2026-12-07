import { useState } from 'react';
import { motion } from 'motion/react';
import { Database, Snowflake, ExternalLink, Code2, Zap, Layers, Boxes, Radio, ArrowRight } from 'lucide-react';
import { SOURCES, MARKETPLACE_IDS } from '@/data/sources';
import { TABS } from '@/app/tabs';
import { useApp } from '@/app/store';
import { Kpi, Panel } from '@/ui/kit';
import { DetailPanel, KV, Callout } from '@/ui/DetailPanel';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';

const SQL: Record<string, string> = {
  wingbits: `-- GPS integrity per H3 cell (GPSJam method)
WITH per_ac AS (
  SELECT H3_LATLNG_TO_CELL_STRING(LA, LO, 3) AS hex, H,
         AVG(NP) AS avg_nacp
  FROM MKT_WINGBITS_ADSB.PUBLIC.AIRCRAFTPOSITIONDATA
  WHERE NP IS NOT NULL
  GROUP BY 1, 2)
SELECT hex, COUNT(*) AS aircraft,
       COUNT_IF(avg_nacp < 8) AS degraded
FROM per_ac GROUP BY hex;`,
  opencellid: `-- Terrestrial coverage footprint
SELECT H3_LATLNG_TO_CELL_STRING(LAT::FLOAT, LON::FLOAT, 3) hex,
       COUNT(*) towers,
       COUNT_IF(RADIO = 'LTE') lte,
       COUNT_IF(RADIO = 'NR')  nr,
       MODE(MCC) mcc
FROM MKT_OPENCELLID.PUBLIC.RAW_CELL_TOWERS
GROUP BY hex;`,
  lli: `-- Vessel tracks, one point per 10 minutes
SELECT MMSI, VESSEL_NAME, TYPE_CARGO,
  ARRAY_AGG(ARRAY_CONSTRUCT(LONGITUDE, LATITUDE, s))
    WITHIN GROUP (ORDER BY s) AS path
FROM MKT_LLI_HORMUZ.MARKETPLACE_LISTINGS_SCHEMA
     .SEAORBIS_HORMUZ_20260315_SAMPLE_DATA_SV
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY MMSI, FLOOR(s/600) ORDER BY s) = 1
GROUP BY 1, 2, 3;`,
  ambee: `-- Live hazard events
SELECT "event_type", "event_name", "date",
       "lat", "lng", "alert_level", "source"
FROM MKT_AMBEE_DISASTERS.ND.ND_ACTUALS
WHERE "date" >= '2025-11-01';`,
  fema: `-- County risk, loss and resilience
SELECT STCOFIPS, COUNTY, STATEABBRV, POPULATION,
       RISK_SCORE, RISK_RATNG, EAL_VALT,
       SOVI_SCORE, RESL_SCORE, HRCN_RISKS
FROM MKT_FEMA_NRI.NRI_SCH.NRI_COUNTIES;`,
};

const ROWS: Record<string, number> = { wingbits: 3288301, opencellid: 5256962, lli: 1588994, ambee: 871, fema: 3231 };

export default function SourcesTab() {
  const setTab = useApp((s) => s.setTab);
  const [open, setOpen] = useState<string | null>(null);
  const totalRows = Object.values(ROWS).reduce((a, b) => a + b, 0);
  const sel = open ? SOURCES[open] : null;

  return (
    <div className="absolute inset-0 overflow-y-auto overflow-x-hidden">
      <div className="pointer-events-none fixed inset-0 grid-bg opacity-50" />
      <div className="pointer-events-none absolute -right-40 top-10 h-[520px] w-[520px] rounded-full bg-snow/15 blur-[140px]" />
      <div className="relative mx-auto max-w-[1500px] space-y-5 px-6 pb-16 pt-28">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Marketplace listings mounted" value={5} sub="free · instant · zero-copy" tone="#29b5e8" icon={<Snowflake size={11} />} />
          <Kpi label="Rows available in place" value={totalRows} format={(v) => `${(v / 1e6).toFixed(1)}M`} sub="no files moved" tone="#4cc9ff" icon={<Database size={11} />} />
          <Kpi label="Pipelines built" value={0} sub="CREATE DATABASE … FROM LISTING" tone="#23e5a0" icon={<Zap size={11} />} />
          <Kpi label="Tabs powered by Marketplace" value={TABS.filter((t) => t.sources.some((s) => SOURCES[s]?.kind === 'marketplace') && t.id !== 'sources').length} sub="of 11 visual tabs" tone="#ffd36b" icon={<Layers size={11} />} />
        </div>

        <Panel title="How the data flows">
          <FlowDiagram />
        </Panel>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {MARKETPLACE_IDS.map((id, i) => {
            const s = SOURCES[id];
            const tabs = TABS.filter((t) => t.sources.includes(id) && t.id !== 'sources');
            return (
              <motion.div key={id} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.07 }} className="glass grad-border relative flex flex-col overflow-hidden rounded-xl p-4">
                <div className="border-beam absolute inset-x-0 top-0 h-[2px] opacity-70" />
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-snow">{s.provider}</div>
                    <div className="mt-0.5 text-[15px] font-semibold leading-snug text-white">{s.listing?.title}</div>
                  </div>
                  <a href={s.listing?.url} target="_blank" rel="noreferrer" className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" title="Open listing">
                    <ExternalLink size={14} />
                  </a>
                </div>
                <div className="mt-3 space-y-1 text-[12px]">
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">Database</span>
                    <span className="mono text-snow">{s.listing?.database}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">Rows</span>
                    <span className="mono text-slate-200">{ROWS[id].toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">Snapshot</span>
                    <span className="mono text-right text-slate-300">{s.snapshot}</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">Listing</span>
                    <span className="mono text-slate-300">{s.listing?.globalName}</span>
                  </div>
                </div>
                <p className="mt-3 text-[12px] leading-relaxed text-slate-400">{s.howUsed}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {tabs.map((t) => (
                    <button key={t.id} onClick={() => setTab(t.id)} className="flex items-center gap-1 rounded-md bg-iri-500/15 px-2 py-1 text-[11px] text-iri-200 hover:bg-iri-500/25">
                      {t.title} <ArrowRight size={10} />
                    </button>
                  ))}
                </div>
                <button onClick={() => setOpen(id)} className="mt-3 flex items-center justify-center gap-1.5 rounded-lg border border-white/10 py-1.5 text-[11.5px] text-slate-300 hover:bg-white/5">
                  <Code2 size={12} /> Show the SQL
                </button>
              </motion.div>
            );
          })}
          <div className="glass flex flex-col rounded-xl p-4">
            <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-ok">Also real · not Marketplace</div>
            <div className="mt-2 space-y-2.5 text-[12.5px]">
              {(['celestrak', 'financials', 'apogeelaunch'] as const).map((k) => (
                <div key={k} className="rounded-lg bg-white/[0.03] px-3 py-2">
                  <div className="font-semibold text-white">{SOURCES[k].name}</div>
                  <div className="text-[11.5px] text-slate-400">{SOURCES[k].howUsed}</div>
                </div>
              ))}
              <div className="rounded-lg border border-violet/30 bg-violet/10 px-3 py-2">
                <div className="font-semibold text-violet">Simulated</div>
                <div className="text-[11.5px] text-slate-400">{SOURCES.sim.howUsed} Every simulated element carries a purple badge.</div>
              </div>
            </div>
          </div>
        </div>

        <Panel title="Phase 2 · live in Snowflake">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {[
              { icon: <Radio size={15} />, t: 'Snowpipe Streaming + Dynamic Tables', d: 'Stream satellite telemetry and ADS-B in seconds; keep health features fresh automatically.' },
              { icon: <Boxes size={15} />, t: 'Snowflake ML forecasting', d: 'Replace the simulated failure forecasts in the digital twin with real models over real telemetry.' },
              { icon: <Zap size={15} />, t: 'Cortex AI + Agents', d: 'Ask "which satellites need attention this week?" across telemetry, maintenance logs and conjunctions.' },
              { icon: <Snowflake size={15} />, t: 'Host the app on Snowflake', d: 'Same React app, served next to the data with governed, role-based access.' },
            ].map((x) => (
              <div key={x.t} className="rounded-lg border border-white/8 bg-white/[0.03] p-3" onMouseEnter={() => showTip(<TipBody title={x.t} accent="#29b5e8" foot={x.d} />)} onMouseLeave={hideTip}>
                <div className="flex items-center gap-2 text-[13px] font-semibold text-white">
                  <span className="text-snow">{x.icon}</span>
                  {x.t}
                </div>
                <div className="mt-1 text-[12px] text-slate-400">{x.d}</div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <DetailPanel open={!!sel} onClose={() => setOpen(null)} tone="info" title={sel?.listing?.title} subtitle={sel?.provider} width={460}>
        {sel && open && (
          <>
            <KV
              rows={[
                ['Mounted as', sel.listing!.database],
                ['Objects', sel.listing!.objects.join(', ')],
                ['Global name', sel.listing!.globalName],
                ['Volume', sel.rows ?? ''],
              ]}
            />
            <div>
              <div className="label mb-1.5">SQL run in Snowflake</div>
              <pre className="mono overflow-x-auto rounded-lg border border-white/10 bg-ink-950/80 p-3 text-[11px] leading-relaxed text-iri-100">{SQL[open]}</pre>
            </div>
            <Callout tone="info" icon={<Snowflake size={13} />} title="Getting the data took two statements">
              <code className="mono text-[11px]">CALL SYSTEM$ACCEPT_LEGAL_TERMS('DATA_EXCHANGE_LISTING', '{sel.listing!.globalName}');</code>
              <br />
              <code className="mono text-[11px]">CREATE DATABASE {sel.listing!.database} FROM LISTING '{sel.listing!.globalName}';</code>
            </Callout>
          </>
        )}
      </DetailPanel>
    </div>
  );
}

function FlowDiagram() {
  const left = MARKETPLACE_IDS.map((id) => SOURCES[id].provider.split(' (')[0]);
  const right = ['Whitespace', 'AeroTrace Skies', 'GPS Under Attack', 'Strait of Hormuz', 'Grid Goes Dark'];
  const W = 1200;
  const H = 260;
  const yL = (i: number) => 30 + i * 50;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-[260px] w-full">
      <defs>
        <linearGradient id="fl" x1="0" x2="1">
          <stop offset="0%" stopColor="#29b5e8" />
          <stop offset="100%" stopColor="#9d7bff" />
        </linearGradient>
        <filter id="glow">
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {left.map((l, i) => (
        <g key={l}>
          <path d={`M230 ${yL(i)} C 380 ${yL(i)}, 420 130, 520 130`} fill="none" stroke="url(#fl)" strokeWidth={1.6} strokeDasharray="6 8" opacity={0.8}>
            <animate attributeName="stroke-dashoffset" from="28" to="0" dur="1.2s" repeatCount="indefinite" />
          </path>
          <rect x={20} y={yL(i) - 16} width={210} height={32} rx={8} fill="rgba(41,181,232,0.1)" stroke="rgba(41,181,232,0.45)" />
          <text x={36} y={yL(i) + 4} fill="#cfefff" fontSize={13} fontWeight={600}>
            {l}
          </text>
        </g>
      ))}
      <g filter="url(#glow)">
        <rect x={520} y={70} width={200} height={120} rx={16} fill="rgba(41,181,232,0.14)" stroke="#29b5e8" strokeWidth={1.5} />
      </g>
      <text x={620} y={112} textAnchor="middle" fill="#fff" fontSize={16} fontWeight={700}>
        Snowflake
      </text>
      <text x={620} y={134} textAnchor="middle" fill="#9fdcf5" fontSize={11.5}>
        H3 geospatial · SQL · zero-copy shares
      </text>
      <text x={620} y={154} textAnchor="middle" fill="#9fdcf5" fontSize={11.5}>
        10.1M rows joined in place
      </text>
      <path d="M720 130 C 800 130, 820 130, 880 130" fill="none" stroke="url(#fl)" strokeWidth={2} strokeDasharray="6 8">
        <animate attributeName="stroke-dashoffset" from="28" to="0" dur="1s" repeatCount="indefinite" />
      </path>
      <rect x={880} y={105} width={120} height={50} rx={10} fill="rgba(157,123,255,0.12)" stroke="rgba(157,123,255,0.5)" />
      <text x={940} y={127} textAnchor="middle" fill="#e2d8ff" fontSize={12.5} fontWeight={600}>
        React app
      </text>
      <text x={940} y={143} textAnchor="middle" fill="#b9a8f0" fontSize={10.5}>
        deck.gl · three.js
      </text>
      {right.map((r, i) => (
        <g key={r}>
          <path d={`M1000 130 C 1040 130, 1040 ${yL(i)}, 1060 ${yL(i)}`} fill="none" stroke="rgba(157,123,255,0.6)" strokeWidth={1.2} />
          <text x={1068} y={yL(i) + 4} fill="#d4e0f5" fontSize={12}>
            {r}
          </text>
        </g>
      ))}
    </svg>
  );
}
