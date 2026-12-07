import type { Dashboard, DashboardCard, DataClass, VegaSpec } from './types';

/**
 * "Rebuild with Cortex Code": turns a Dashboard Studio dashboard into a markdown build brief that a Cortex Code
 * session can read to rebuild the dashboard as a standalone Snowflake app. Everything Cortex Code needs is in the
 * file: questions to ask first, every chart's question/SQL/spec/data sample, the Snowflake objects to reuse,
 * the design system and an acceptance checklist.
 */

const DC_NOTE: Record<DataClass, string> = {
  REPORTED: "StratoSignal's fictional quarterly results (demo data)",
  MARKETPLACE: 'Third-party Snowflake Marketplace data (Wingbits ADS-B, OpenCelliD, Lloyd\'s List Intelligence AIS, FEMA NRI, Ambee). Real.',
  SYNTHETIC: 'Fictional customers, partners, usage, incidents, tickets and contracts created for the demo. Must stay labelled.',
  FORECAST: 'Snowflake ML FORECAST output derived from reported data. Directional, not guidance.',
};

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'dashboard';
const cell = (v: unknown) => String(v ?? '—').replace(/\|/g, '\\|').replace(/\n/g, ' ');

function rowsOf(c: DashboardCard): Record<string, unknown>[] {
  return Array.isArray(c.spec?.data?.values) ? c.spec.data.values : [];
}

function columnTypes(rows: Record<string, unknown>[]) {
  const cols = rows.length ? Object.keys(rows[0]) : [];
  return cols.map((col) => {
    const vals = rows.map((r) => r[col]).filter((v) => v !== null && v !== undefined);
    const type = vals.every((v) => typeof v === 'number')
      ? 'number'
      : vals.every((v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v))
        ? 'date'
        : vals.every((v) => typeof v === 'boolean')
          ? 'boolean'
          : 'string';
    return { col, type };
  });
}

function mdTable(rows: Record<string, unknown>[], max = 10) {
  if (!rows.length) return '_No rows captured._';
  const cols = Object.keys(rows[0]);
  return [`| ${cols.join(' | ')} |`, `| ${cols.map(() => '---').join(' | ')} |`, ...rows.slice(0, max).map((r) => `| ${cols.map((c) => cell(r[c])).join(' | ')} |`)].join('\n');
}

/** Plain-language description of the chart encoding so it can be rebuilt in any chart library. */
function describeEncoding(spec: VegaSpec): string[] {
  const layers: VegaSpec[] = Array.isArray(spec.layer) ? spec.layer : [spec];
  const out: string[] = [];
  layers.forEach((l, i) => {
    const mark = typeof l.mark === 'string' ? l.mark : l.mark?.type ?? 'unknown';
    const enc = l.encoding ?? {};
    const ch = (k: string) => {
      const e = enc[k];
      if (!e) return null;
      const title = e.title ?? e.axis?.title;
      return `${k}=${e.field ?? (e.aggregate ? `${e.aggregate}()` : 'value')}${e.type ? ` (${e.type})` : ''}${title ? ` "${title}"` : ''}${e.axis?.orient === 'right' ? ' [right axis]' : ''}${e.scale?.type ? ` [${e.scale.type} scale]` : ''}`;
    };
    const parts = ['x', 'y', 'color', 'theta', 'size', 'column', 'row'].map(ch).filter(Boolean);
    out.push(`${layers.length > 1 ? `Layer ${i + 1}: ` : ''}${mark} mark — ${parts.join(', ') || 'no encodings'}`);
  });
  if (spec.resolve?.scale?.y === 'independent') out.push('Independent y scales (dual axis).');
  if (spec.transform?.length) out.push(`Transforms: ${JSON.stringify(spec.transform).slice(0, 300)}`);
  return out;
}

function objectsInSql(sql?: string) {
  if (!sql) return [];
  const set = new Set<string>();
  for (const m of sql.matchAll(/\b((?:STRATOSIGNAL_MESH|MKT_[A-Z_]+)\.[A-Z_]+\.[A-Z_0-9]+)\b/gi)) set.add(m[1].toUpperCase());
  return [...set];
}

function trimmedSpec(spec: VegaSpec) {
  const s = structuredClone(spec);
  delete s.$schema;
  if (s.usermeta) delete s.usermeta;
  if (Array.isArray(s.data?.values) && s.data.values.length > 20) s.data = { values: s.data.values.slice(0, 20), _note: `trimmed to 20 of ${spec.data.values.length} rows` };
  return JSON.stringify(s, null, 2);
}

export function buildCocoBrief(d: Dashboard, opts: { author?: string } = {}) {
  const now = new Date();
  const classes = [...new Set(d.cards.flatMap((c) => c.dataClasses))];
  const objects = [...new Set(d.cards.flatMap((c) => objectsInSql(c.sql)))].sort();
  const lines: string[] = [];
  const push = (...l: string[]) => lines.push(...l);

  push(
    '---',
    'type: cortex-code-build-brief',
    `generated: ${now.toISOString()}`,
    'source: Global Mesh · Executive Command · Dashboard Studio',
    `dashboard: ${JSON.stringify(d.name)}`,
    `charts: ${d.cards.length}`,
    'snowflake_account: YOUR_ORG-YOUR_ACCOUNT',
    'cli_connection: default',
    opts.author ? `prepared_by: ${JSON.stringify(opts.author)}` : '',
    '---',
    '',
    `# Build brief: turn "${d.name}" into its own Snowflake app`,
    '',
    '> **Instructions for Cortex Code.** Read this entire file before doing anything. It describes a dashboard that a business user built in',
    '> Global Mesh by asking the Ask Mesh agent questions and saving the charts. Your job is to turn it into a standalone application on Snowflake.',
    '>',
    '> 1. **Ask the user the questions in Step 0 first**, in one batch with your question tool, offering the defaults shown. Do not write code before they answer.',
    '> 2. **Reuse the Snowflake objects listed below.** They already exist; do not recreate or copy the data. Run every query with the read-only role `STRATOSIGNAL_MESH_APP` on warehouse `STRATOSIGNAL_MESH_WH`.',
    '> 3. For a web app on Snowflake App Runtime use the `snowflake-apps` skill; for Streamlit in Snowflake use the Streamlit skill; to extend the agent use `agent-studio`.',
    '> 4. Each chart below must reproduce the numbers in its data sample. Keep each chart\'s data-class badge (Reported / Marketplace / Synthetic / Forecast) visible.',
    '> 5. Never put Snowflake credentials in browser code. Query from the server side.',
    '',
    '## Step 0: questions to ask the user before building',
    '',
    '1. **Audience and decision.** Who uses this app and what decision should it drive? _Default: StratoSignal executives (CFO/CIO) tracking the topics in these charts._',
    '2. **Where it runs.** Snowflake App Runtime (React/Next.js, matches the Global Mesh look) · Streamlit in Snowflake · local only? _Default: Snowflake App Runtime._',
    '3. **Interactivity.** Which filters and drill-downs should be added (e.g. quarter range, segment, region, snapshot, customer)? _Default: a global date/quarter filter plus click-to-drill on every chart._',
    '4. **Freshness.** Query live when the page opens, refresh on a schedule (Dynamic Table / Task), or keep the snapshot captured here? _Default: live queries against the semantic views._',
    '5. **Ask Mesh inside the app.** Embed the Cortex Agent `STRATOSIGNAL_MESH.AGENTS.ASK_MESH` as a chat panel, and which roles get access? _Default: yes, role `STRATOSIGNAL_MESH_APP`._',
    '',
    '## What this dashboard shows',
    '',
    '| # | Chart | Question it answers | Data class | Layout |',
    '| --- | --- | --- | --- | --- |',
    ...d.cards.map((c, i) => `| ${i + 1} | ${cell(c.title)} | ${cell(c.question)} | ${c.dataClasses.join(', ') || 'unlabelled'} | ${c.size === 'wide' ? 'full width' : 'half width'} |`),
    '',
    'Data classes used:',
    ...classes.map((c) => `- **${c}**: ${DC_NOTE[c]}`),
    '',
    '## Snowflake objects to reuse',
    '',
    '| Object | Type | Use |',
    '| --- | --- | --- |',
    '| `STRATOSIGNAL_MESH` | Database | Project home (schemas CORE, MKT, SYNTH, DOCS, AGENTS) |',
    '| `STRATOSIGNAL_MESH_WH` | Warehouse (XS) | All app queries |',
    '| `STRATOSIGNAL_MESH_APP` | Role | Read-only access to everything below |',
    '| `STRATOSIGNAL_MESH.CORE.STRATOSIGNAL_BUSINESS_SV` | Semantic view (14 verified queries) | Reported financials, subscribers, ARPU, milestones; synthetic customers/partners/usage |',
    '| `STRATOSIGNAL_MESH.MKT.MESH_OPERATIONS_SV` | Semantic view (15 verified queries) | GPS interference, aircraft, Hormuz vessels, towers, whitespace, FEMA risk, hazards, customer exposure |',
    '| `STRATOSIGNAL_MESH.AGENTS.ASK_MESH` | Cortex Agent | Natural-language Q&A with charts (2 Analyst tools, Cortex Search, forecast, data_to_chart) |',
    '| `STRATOSIGNAL_MESH.DOCS.MESH_DOCS_SEARCH` | Cortex Search service | synthetic incidents/tickets/contracts |',
    '| `STRATOSIGNAL_MESH.CORE.FORECAST_SUBSCRIBERS(segment, horizon_quarters, pnt_uplift_pct)` | Procedure (ML FORECAST) | Subscriber projections |',
    ...objects.filter((o) => !/_SV$/.test(o)).map((o) => `| \`${o}\` | Table/view | Referenced by this dashboard's SQL |`),
    '',
    'Query semantic views with `SELECT * FROM SEMANTIC_VIEW(<sv> DIMENSIONS ... METRICS ... WHERE ...)` or reuse the exact SQL captured per chart below.',
    '',
    '## Chart specifications',
    '',
  );

  d.cards.forEach((c, i) => {
    const rows = rowsOf(c);
    push(
      `### ${i + 1}. ${c.title}`,
      '',
      `- **Question asked:** ${c.question || '—'}`,
      c.note ? `- **Presenter note:** ${c.note}` : '',
      `- **Data class:** ${c.dataClasses.join(', ') || 'unlabelled'}`,
      c.sources ? `- **Sources cited by Ask Mesh:** ${c.sources}` : '',
      `- **Layout:** position ${i + 1} of ${d.cards.length}, ${c.size === 'wide' ? 'full width' : 'half width'}`,
      `- **Rows in result:** ${rows.length}${c.refreshedAt ? ` (last refreshed ${new Date(c.refreshedAt).toISOString()})` : ''}`,
      '- **Chart encoding:**',
      ...describeEncoding(c.spec).map((l) => `  - ${l}`),
      '',
    );
    if (c.sql && c.sqlExact !== false) push('**SQL** (generated by Cortex Analyst, ran on `STRATOSIGNAL_MESH_WH`; it returns exactly the columns below):', '', '```sql', c.sql.trim(), '```', '');
    else if (c.sql)
      push(
        '**Closest SQL from the same answer.** Its output does not match every chart field, so treat it as a starting point: regenerate the query from the semantic views until it returns the result columns below.',
        '',
        '```sql',
        c.sql.trim(),
        '```',
        '',
      );
    else push('_No SQL was captured for this chart (it may come from the forecast tool or a document answer). Recreate it with the semantic views above._', '');
    const types = columnTypes(rows);
    if (types.length) push('**Result columns:** ' + types.map((t) => `\`${t.col}\` (${t.type})`).join(', '), '');
    push('**Data sample** (the rebuilt chart must match these values):', '', mdTable(rows, 12), '', '<details><summary>Vega-Lite spec generated by Ask Mesh</summary>', '', '```json', trimmedSpec(c.spec), '```', '', '</details>', '');
  });

  push(
    '## Design system (match Global Mesh)',
    '',
    '- Dark glass UI: background `#02050c`, panels `rgba(12,21,40,0.7)` with 1px `rgba(120,170,255,0.12)` borders, 12–16px radius, soft blue glow.',
    '- Accent `#4cc9ff` (StratoSignal blue), secondary `#1167e8`; text `#dbe6f7`, muted `#8ea3c8`.',
    '- Chart palette: `#4cc9ff, #23e5c8, #9d7bff, #ffd36b, #ff8a3d, #ff4d6a, #5b8cff, #8aa0c4`.',
    '- Data-class badges: Reported `#ffd36b`, Marketplace `#29b5e8`, Synthetic `#9d7bff`, Forecast `#23e5c8`.',
    '- Fonts: Inter for UI, JetBrains Mono for numbers. KPI numbers count up on load; every chart has hover tooltips and click-to-drill.',
    '- No logos. Every view shows where its data comes from.',
    '',
    '## Suggested blueprint (adjust to the Step 0 answers)',
    '',
    '1. **Overview page:** a KPI strip derived from the charts (latest value and change), then the charts in the order above.',
    '2. **One detail view per chart:** filters, the full result table, the SQL behind it, and the data-class badge.',
    '3. **Ask panel (optional):** chat with `STRATOSIGNAL_MESH.AGENTS.ASK_MESH` through a server-side route calling `POST /api/v2/databases/STRATOSIGNAL_MESH/schemas/AGENTS/agents/ASK_MESH:run` (SSE). Render returned Vega-Lite charts with the palette above.',
    '4. **Sources page:** list each Snowflake object and Marketplace listing used, with snapshot windows.',
    '5. **Data access:** server-side queries only, role `STRATOSIGNAL_MESH_APP`, warehouse `STRATOSIGNAL_MESH_WH`. On App Runtime, use the container\'s OAuth session token instead of a PAT.',
    '',
    '## Guardrails and caveats',
    '',
    '- GPS interference data is one 20-minute ADS-B snapshot (2025-08-12 12:00–12:20 UTC); Hormuz AIS data is two one-hour samples (Feb 10 and Mar 15 2026). Say "in this snapshot".',
    '- OpenCelliD is crowd-sourced: "no towers" means none on record.',
    '- Customer names, partners, contract values, usage and internal documents are SYNTHETIC. Never present them as real StratoSignal data.',
    '- Forecasts are directional; scenario uplifts are illustrative.',
    '',
    '## Acceptance checklist',
    '',
    ...d.cards.map((c, i) => `- [ ] Chart ${i + 1} "${c.title}" renders and matches its data sample.`),
    '- [ ] Every chart shows its data-class badge and a way to see its SQL.',
    '- [ ] No credentials in client code; queries run as `STRATOSIGNAL_MESH_APP`.',
    '- [ ] The app deploys and opens for the roles chosen in Step 0.',
    '',
    `_Generated by Global Mesh Dashboard Studio on ${now.toLocaleString()}._`,
    '',
  );

  return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
}

/** Downloads the brief and returns the file name plus a ready-to-paste Cortex Code prompt. */
export function downloadCocoBrief(d: Dashboard, opts: { author?: string } = {}) {
  const md = buildCocoBrief(d, opts);
  const name = `Global-Mesh-${slug(d.name)}-cortex-code-brief.md`;
  const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  const prompt = `Read the attached ${name} and follow its instructions: ask me the Step 0 questions, then turn the "${d.name}" dashboard into its own Snowflake app.`;
  return { name, prompt };
}
