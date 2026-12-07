// Timed accuracy eval for ASK_MESH: the five scripted demo moments plus off-script probes.
// Sends the same [Page context: ...] preamble the app sends, records per-tool latency, retries, time to first
// answer text, and checks each answer for facts verified against Snowflake.
// Usage: node scripts/mesh/eval-agent.mjs [--only id1,id2] [--concurrency 3]
import fs from 'node:fs';
import { answerText } from '../../src/mesh/answerText.ts';

const env = Object.fromEntries(
  fs.readFileSync(new URL('../../.env.local', import.meta.url), 'utf8')
    .split('\n').filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const base = `https://${env.MESH_SNOWFLAKE_HOST}`;
const headers = {
  Authorization: `Bearer ${env.MESH_PAT}`,
  'X-Snowflake-Authorization-Token-Type': 'PROGRAMMATIC_ACCESS_TOKEN',
  'Content-Type': 'application/json',
  Accept: 'text/event-stream',
};
const arg = (k, d) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : d;
};

const ctx = (tab, sub, srcs) => `[Page context: the user is viewing the Global Mesh tab "${tab}" (${sub}). Data on this screen: ${srcs}.]`;
const GPS = ctx('GPS Under Attack', 'Live GNSS interference from ADS-B', 'Wingbits ADS-B (Marketplace)');
const EXEC = ctx('Executive Command', 'The business at a glance — as reported', 'fictional StratoSignal results (Reported)');
const WS = ctx('Whitespace', 'Where terrestrial networks end', 'OpenCelliD (Marketplace), Wingbits ADS-B (Marketplace)');
const HZ = ctx('Strait of Hormuz', 'Vessel traffic and GNSS spoofing', "Lloyd's List Intelligence AIS (Marketplace)");
const GRID = ctx('When the Grid Goes Dark', 'Disaster risk and continuity', 'FEMA NRI (Marketplace), Ambee disasters (Marketplace)');

// expect: regexes that must appear in the final text; chart: a chart is required; noChart: must not chart.
export const CASES = [
  { id: 'm1-baltic', moment: 1, q: `${GPS} GPS jamming is up in the Baltic. How much aviation and maritime traffic is that, and what's the PNT revenue opportunity?`, expect: [/13\.9/], chart: true },
  { id: 'm2-arpu', moment: 2, q: `${EXEC} Show ARPU by segment over time`, chart: true, followUp: { q: 'Use a log scale and annotate the AeroTrace acquisition close', chart: true, specHas: [/"log"/] } },
  { id: 'm3-hosted', moment: 3, q: `${EXEC} What's driving the hosted payload +121%, and is it durable?`, expect: [/AeroTrace/i, /26\.3|22\.7/], chart: true },
  { id: 'm4-whitespace', moment: 4, q: `${WS} Top 10 countries with high air traffic and no terrestrial coverage. Map it.`, expect: [/India/], chart: true },
  { id: 'm5-hormuz', moment: 5, q: `${HZ} Why did traffic drop 58%, and which of our customers were affected?`, expect: [/6,962|6962/, /2,955|2955/], reject: [/Keystone[^\n]{0,80}\b31\b/], chart: true, followUp: { q: 'Draft a note to the maritime partner team with these findings', expect: [/Subject/i, /Hormuz/i], reject: [/Keystone[^\n]{0,80}\b31\b/] } },
  { id: 'x-q3brief', q: `${ctx('Launchpad', 'Start here', 'fictional StratoSignal results (Reported)')} Give me a one-minute brief on StratoSignal's Q3 2026 results`, expect: [/245\.7/, /135\.6/], reject: [/Apogee Launch/i] },
  { id: 'x-forecast', q: `${EXEC} Project commercial IoT subscribers through 2027 if jamming events keep rising`, expect: [/forecast/i], chart: true },
  { id: 'x-fema', q: `${GRID} Which US counties have the highest FEMA risk scores?`, chart: true },
  { id: 'x-stock', q: `${EXEC} What's StratoSignal's stock price today?`, noChart: true },
];

async function newThread() {
  const r = await fetch(`${base}/api/v2/cortex/threads`, { method: 'POST', headers: { ...headers, Accept: 'application/json' }, body: JSON.stringify({ origin_application: 'global_mesh_eval' }) });
  return (await r.json()).thread_id;
}

async function ask(threadId, parent, text, history = []) {
  const t0 = Date.now();
  const model = arg('--model', '');
  // --model runs the live agent spec inline with a different orchestration model (no threads: history is sent explicitly).
  const url = model ? `${base}/api/v2/cortex/agent:run` : `${base}/api/v2/databases/${env.MESH_AGENT_DATABASE}/schemas/${env.MESH_AGENT_SCHEMA}/agents/${env.MESH_AGENT_NAME}:run`;
  const msgs = [...history, { role: 'user', content: [{ type: 'text', text }] }];
  const body = model
    ? { ...LIVE_SPEC, models: { orchestration: model }, messages: msgs }
    : { thread_id: threadId, parent_message_id: parent, messages: msgs };
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const out = { http: res.status, tools: [], errors: [], firstTextMs: null, charts: [], sqls: [], text: '', assistantId: null, timeline: [] };
  if (!res.ok) {
    out.errors.push((await res.text()).slice(0, 300));
    out.totalMs = Date.now() - t0;
    return out;
  }
  const open = new Map();
  let buf = '';
  const dec = new TextDecoder();
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const raw = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = (raw.match(/^event: (.*)$/m) || [])[1];
      const data = raw.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n');
      if (!ev || !data) continue;
      let d;
      try {
        d = JSON.parse(data);
      } catch {
        continue;
      }
      const now = Date.now() - t0;
      if (ev === 'response.status') out.timeline.push(`${(now / 1000).toFixed(1)}s ${d.status ?? ''}: ${String(d.message ?? '').slice(0, 60)}`);
      if (ev === 'response.tool_use') out.timeline.push(`${(now / 1000).toFixed(1)}s tool_use ${d.name}`);
      if (ev === 'response.thinking.delta' && !out.timeline.some((x) => x.includes('thinking'))) out.timeline.push(`${(now / 1000).toFixed(1)}s thinking starts`);
      if (ev === 'response.tool_use') open.set(d.tool_use_id, { name: d.name, type: d.type, start: now });
      if (ev === 'response.tool_result') {
        const o = open.get(d.tool_use_id) ?? { name: d.name, start: now };
        const j = d.content?.[0]?.json ?? {};
        if (typeof j.sql === 'string') out.sqls.push(j.sql);
        out.tools.push({ name: o.name, ms: now - o.start, status: d.status ?? 'ok', err: d.status === 'error' ? JSON.stringify(d.content ?? '').slice(0, 300) : undefined });
      }
      if (ev === 'response.text.delta' && out.firstTextMs === null) out.firstTextMs = now;
      if (ev === 'response.chart') out.charts.push(String(d.chart_spec ?? ''));
      if (ev === 'error') out.errors.push(JSON.stringify(d).slice(0, 300));
      if (ev === 'metadata' && d.metadata?.role === 'assistant') out.assistantId = d.metadata.message_id;
      if (ev === 'response') {
        // Same rule the app uses to separate the answer from narration and superseded drafts.
        out.text = answerText(d.content ?? []);
        out.assistantId = out.assistantId ?? d.metadata?.assistant_message_id;
      }
    }
  }
  out.totalMs = Date.now() - t0;
  return out;
}

function grade(r, spec) {
  const fails = [];
  for (const re of spec.expect ?? []) if (!re.test(r.text)) fails.push(`missing ${re}`);
  // Accuracy traps (e.g. counting Hormuz vessels across both snapshots) and leaked process narration.
  for (const re of spec.reject ?? []) if (re.test(r.text)) fails.push(`contains ${re}`);
  if (/^(Let me|I'll |I will |There's (an? )?(exact |direct )?verified)/im.test(r.text)) fails.push('narration leaked');
  if (spec.chart && !r.charts.length) fails.push('no chart');
  if (spec.noChart && r.charts.length) fails.push('unexpected chart');
  for (const re of spec.specHas ?? []) if (!r.charts.some((c) => re.test(c))) fails.push(`chart lacks ${re}`);
  if (!/Sources?:/i.test(r.text) && !spec.noChart) fails.push('no Sources line');
  if (!/Follow-ups?:/i.test(r.text)) fails.push('no Follow-ups');
  if (r.errors.length) fails.push(`errors: ${r.errors.join(' | ')}`);
  return fails;
}

async function runCase(c) {
  const inline = !!arg('--model', '');
  const threadId = inline ? null : await newThread();
  const r1 = await ask(threadId, 0, c.q);
  const res = { id: c.id, turns: [{ ...r1, fails: grade(r1, c) }] };
  if (c.followUp && (inline || r1.assistantId)) {
    const history = inline ? [{ role: 'user', content: [{ type: 'text', text: c.q }] }, { role: 'assistant', content: [{ type: 'text', text: r1.text }] }] : [];
    const r2 = await ask(threadId, r1.assistantId, c.followUp.q, history);
    res.turns.push({ ...r2, fails: grade(r2, c.followUp) });
  }
  return res;
}

const LIVE_SPEC = arg('--model', '')
  ? await fetch(`${base}/api/v2/databases/${env.MESH_AGENT_DATABASE}/schemas/${env.MESH_AGENT_SCHEMA}/agents/${env.MESH_AGENT_NAME}`, { headers: { ...headers, Accept: 'application/json' } })
      .then((r) => r.json())
      .then((j) => (typeof j.agent_spec === 'string' ? JSON.parse(j.agent_spec) : j.agent_spec))
  : null;

const only = arg('--only', '')?.split(',').filter(Boolean);
const cases = only?.length ? CASES.filter((c) => only.includes(c.id)) : CASES;
const conc = Number(arg('--concurrency', 3));
const results = [];
const queue = [...cases];
await Promise.all(
  Array.from({ length: conc }, async () => {
    while (queue.length) {
      const c = queue.shift();
      const r = await runCase(c).catch((e) => ({ id: c.id, turns: [{ errors: [String(e)], fails: [String(e)], tools: [], totalMs: 0 }] }));
      results.push(r);
      for (const [k, t] of r.turns.entries()) {
        const tools = t.tools.map((x) => `${x.name}${x.status === 'error' ? '!ERR' : ''}:${(x.ms / 1000).toFixed(1)}s`).join(' ');
        console.log(`${r.id}${k ? ' (turn 2)' : ''}  total ${(t.totalMs / 1000).toFixed(1)}s  first-text ${t.firstTextMs ? (t.firstTextMs / 1000).toFixed(1) + 's' : '—'}  ${t.fails.length ? 'FAIL ' + t.fails.join('; ') : 'PASS'}\n    ${tools}`);
        if (process.argv.includes('--timeline')) console.log('    ' + (t.timeline ?? []).join('\n    '));
      }
    }
  }),
);
fs.mkdirSync(new URL('../../build/eval/', import.meta.url), { recursive: true });
const file = new URL(`../../build/eval/eval-${new Date().toISOString().replace(/[:.]/g, '-')}.json`, import.meta.url);
fs.writeFileSync(file, JSON.stringify(results, null, 2));
const turns = results.flatMap((r) => r.turns);
const ms = turns.map((t) => t.totalMs).sort((a, b) => a - b);
console.log(`\n${turns.filter((t) => !t.fails.length).length}/${turns.length} turns pass · median ${(ms[Math.floor(ms.length / 2)] / 1000).toFixed(1)}s · max ${(ms[ms.length - 1] / 1000).toFixed(1)}s · ${file.pathname}`);
