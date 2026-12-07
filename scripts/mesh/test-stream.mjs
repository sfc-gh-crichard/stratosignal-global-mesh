// Streams two turns on one thread against ASK_MESH using .env.local (PAT never printed) and summarises SSE events.
// Usage: node scripts/mesh/test-stream.mjs
import fs from 'node:fs';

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

async function run(threadId, parent, text) {
  const url = `${base}/api/v2/databases/${env.MESH_AGENT_DATABASE}/schemas/${env.MESH_AGENT_SCHEMA}/agents/${env.MESH_AGENT_NAME}:run`;
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ thread_id: threadId, parent_message_id: parent, messages: [{ role: 'user', content: [{ type: 'text', text }] }] }) });
  console.log('HTTP', res.status);
  const counts = {};
  let buf = '';
  let assistantId = null;
  let final = null;
  const dec = new TextDecoder();
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const raw = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = (raw.match(/^event: (.*)$/m) || [])[1];
      const data = raw.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n');
      if (!ev) continue;
      counts[ev] = (counts[ev] || 0) + 1;
      if (ev === 'metadata') {
        const m = JSON.parse(data).metadata;
        if (m.role === 'assistant') assistantId = m.message_id;
      }
      if (ev === 'response') final = JSON.parse(data);
      if (ev === 'error') console.log('ERROR', data.slice(0, 400));
      if (ev === 'response.tool_result') {
        const d = JSON.parse(data);
        console.log('  tool_result', d.type, d.name, d.status, JSON.stringify(d.content?.[0]?.json ?? {}).slice(0, 160));
      }
    }
  }
  console.log('events', counts);
  if (final) {
    const types = final.content.map((c) => c.type);
    console.log('content types', types);
    const chart = final.content.find((c) => c.type === 'chart');
    if (chart) console.log('chart spec head', chart.chart.chart_spec.slice(0, 400));
    const text = final.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    console.log('text tail', text.slice(-500));
    console.log('metadata', JSON.stringify(final.metadata).slice(0, 300));
  }
  return assistantId ?? final?.metadata?.assistant_message_id;
}

const t = await fetch(`${base}/api/v2/cortex/threads`, { method: 'POST', headers: { ...headers, Accept: 'application/json' }, body: JSON.stringify({ origin_application: 'global_mesh' }) }).then((r) => r.json());
console.log('thread', t.thread_id);
const a1 = await run(t.thread_id, 0, '[Page context: Global Mesh tab "Executive Command".] Show ARPU by segment over time');
console.log('---- turn 2, parent', a1);
await run(t.thread_id, a1, 'Use a log scale and annotate the AeroTrace acquisition close');
