import { meshApi } from './agentClient';
import { specToSvg } from './vega';
import type { DataClass, Dashboard, DashboardCard } from './types';

const DC: Record<DataClass, { label: string; light: string; dark: string; note: string }> = {
  REPORTED: { label: 'Reported', light: '#9a7400', dark: '#ffd36b', note: "StratoSignal's fictional quarterly results (demo data)" },
  MARKETPLACE: { label: 'Marketplace', light: '#0e8fc2', dark: '#29b5e8', note: 'Third-party data from the Snowflake Marketplace' },
  SYNTHETIC: { label: 'Synthetic', light: '#6b4fd8', dark: '#9d7bff', note: 'Fictional data created for this demo' },
  FORECAST: { label: 'Forecast', light: '#0f9a8a', dark: '#23e5c8', note: 'Model output (Snowflake ML), not guidance' },
};

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'dashboard';

function badge(c: DataClass) {
  return `<span class="badge" style="--c-l:${DC[c].light};--c-d:${DC[c].dark}">${DC[c].label}</span>`;
}

function dataTable(card: DashboardCard) {
  const rows: Record<string, unknown>[] = Array.isArray(card.spec?.data?.values) ? card.spec.data.values.slice(0, 25) : [];
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  return `<div class="table-wrap"><table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${cols.map((c) => `<td>${esc(r[c] === null ? '—' : r[c])}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
}

/** Asks Ask Mesh's model for a 3-bullet executive summary grounded only in the dashboard's chart data. */
export async function executiveSummary(d: Dashboard): Promise<string[]> {
  const parts = d.cards.map((c, i) => {
    const rows = Array.isArray(c.spec?.data?.values) ? c.spec.data.values.slice(0, 30) : [];
    return `Chart ${i + 1}: "${c.title}" [${c.dataClasses.join(', ') || 'unlabelled'}]${c.note ? ` Note: ${c.note}.` : ''} Question: ${c.question}. Data: ${JSON.stringify(rows)}`;
  });
  const prompt = `You are writing the executive summary for an StratoSignal Communications leadership dashboard titled "${d.name}".
Using ONLY the chart data below, write exactly 3 bullets for a CFO/CIO audience. Each bullet: one sentence, at most 32 words, with specific numbers, and the data class in parentheses where it matters (Reported, Marketplace, Synthetic, Forecast). Never present Synthetic or Forecast figures as actual results. No preamble, no headings. Output only lines starting with "- ".

${parts.join('\n\n')}`;
  const r = await meshApi.summarize(prompt.slice(0, 38_000));
  return r.text
    .split('\n')
    .map((l) => l.replace(/^\s*[-•*]\s*/, '').trim())
    .filter((l, i, a) => l && a.indexOf(l) === i)
    .slice(0, 3);
}

export async function buildShareHtml(d: Dashboard, opts: { summary: string[] | null; author: string }) {
  const now = new Date();
  const dateStr = now.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  const classes = [...new Set(d.cards.flatMap((c) => c.dataClasses))];
  const cards = await Promise.all(
    d.cards.map(async (c, i) => {
      const w = c.size === 'wide' ? 1040 : 520;
      const [light, dark] = await Promise.all([specToSvg(c.spec, 'light', w, 300, `c${i}l-`), specToSvg(c.spec, 'dark', w, 300, `c${i}d-`)]);
      return { c, light, dark };
    }),
  );
  const meta = {
    generated: now.toISOString().slice(0, 10),
    intent: `Shared Global Mesh dashboard "${d.name}" built with Ask Mesh (Snowflake Cortex Agent STRATOSIGNAL_MESH.AGENTS.ASK_MESH)`,
    dataSources: [{ type: 'agent', agent: 'STRATOSIGNAL_MESH.AGENTS.ASK_MESH', account: 'YOUR_ORG-YOUR_ACCOUNT' }],
    sections: d.cards.map((c, i) => ({ id: `chart-${i + 1}`, title: c.title, question: c.question, dataSources: c.sql ? [{ type: 'query', warehouse: 'STRATOSIGNAL_MESH_WH', sql: c.sql }] : [], dataClasses: c.dataClasses })),
  };
  const metaJson = JSON.stringify(meta, null, 1).replace(/</g, '\\u003c');

  const section = ({ c, light, dark }: (typeof cards)[number], i: number) => `
    <section class="card${c.size === 'wide' ? ' wide' : ''}" id="chart-${i + 1}">
      <div class="card-head">
        <h2>${esc(c.title)}</h2>
        <div class="badges">${c.dataClasses.map(badge).join('')}</div>
      </div>
      ${c.note ? `<p class="note">${esc(c.note)}</p>` : ''}
      <figure class="chart"><div class="svg-light">${light}</div><div class="svg-dark">${dark}</div></figure>
      <details>
        <summary>How this was built</summary>
        <dl>
          <dt>Question asked</dt><dd>${esc(c.question || '—')}</dd>
          ${c.sources ? `<dt>Sources</dt><dd>${esc(c.sources)}</dd>` : ''}
          ${c.refreshedAt ? `<dt>Data refreshed</dt><dd>${esc(new Date(c.refreshedAt).toLocaleString())}</dd>` : ''}
        </dl>
        ${c.sql ? `<div class="label">SQL (Snowflake)</div><pre><code>${esc(c.sql)}</code></pre>` : ''}
        ${dataTable(c)}
      </details>
    </section>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="snowflake-source" content="cortex-agent-authored" />
<title>${esc(d.name)} · Global Mesh</title>
<script type="application/json" id="snowflake-report-metadata">${metaJson}</script>
<style>
  :root { color-scheme: light dark;
    --bg: light-dark(#f5f8fd, #040914); --panel: light-dark(#ffffff, #0b1428); --panel2: light-dark(#eef3fb, #0f1a31);
    --line: light-dark(#dce4f0, #1d2c4b); --text: light-dark(#1b2638, #dbe6f7); --muted: light-dark(#5b6b85, #8ea3c8);
    --head: light-dark(#0b1a33, #ffffff); --accent: light-dark(#0b6fd6, #4cc9ff); }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.55 -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", system-ui, sans-serif; }
  .wrap { max-width: 1120px; width: 100%; margin: 0 auto; padding: clamp(16px, 4vw, 36px); }
  header.hero { position: relative; overflow: hidden; border: 1px solid var(--line); border-radius: 20px; padding: clamp(20px, 4vw, 34px);
    background: linear-gradient(135deg, light-dark(#e8f2ff, #0b1834), light-dark(#ffffff, #060d1e)); }
  header.hero::after { content: ""; position: absolute; right: -90px; top: -90px; width: 300px; height: 300px; border-radius: 50%;
    background: radial-gradient(circle, light-dark(rgba(11,111,214,.16), rgba(76,201,255,.24)), transparent 70%); }
  .brand { display: flex; align-items: center; gap: 10px; font-size: 11.5px; font-weight: 700; letter-spacing: .2em; text-transform: uppercase; color: var(--accent); position: relative; z-index: 1; }
  .brand svg { width: 30px; height: 30px; }
  h1 { color: var(--head); font-size: clamp(26px, 4.4vw, 40px); line-height: 1.12; letter-spacing: -.02em; margin: 12px 0 6px; position: relative; z-index: 1; }
  .byline { color: var(--muted); font-size: 13.5px; position: relative; z-index: 1; }
  .legend { display: flex; flex-wrap: wrap; gap: 8px 16px; margin-top: 16px; font-size: 12px; color: var(--muted); position: relative; z-index: 1; }
  .badge { display: inline-block; font-size: 10px; font-weight: 800; letter-spacing: .09em; text-transform: uppercase; padding: 2px 8px; border-radius: 999px;
    color: light-dark(var(--c-l), var(--c-d)); border: 1px solid light-dark(var(--c-l), var(--c-d)); background: color-mix(in srgb, light-dark(var(--c-l), var(--c-d)) 10%, transparent); }
  .summary { margin: 22px 0 6px; border: 1px solid var(--line); border-left: 4px solid var(--accent); border-radius: 14px; background: var(--panel); padding: 16px 20px; }
  .summary h3 { margin: 0 0 8px; font-size: 12px; letter-spacing: .14em; text-transform: uppercase; color: var(--accent); }
  .summary ul { margin: 0; padding-left: 18px; } .summary li { margin: 6px 0; color: var(--head); }
  .summary .ai { margin-top: 8px; font-size: 11.5px; color: var(--muted); }
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin-top: 18px; }
  .card { border: 1px solid var(--line); border-radius: 16px; background: var(--panel); padding: 16px 18px; min-width: 0; break-inside: avoid; }
  .card.wide { grid-column: 1 / -1; }
  .card-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 6px 12px; }
  .card h2 { margin: 0; font-size: 16px; color: var(--head); line-height: 1.3; }
  .badges { display: flex; gap: 4px; flex-wrap: wrap; }
  .note { margin: 6px 0 0; color: var(--muted); font-size: 13px; }
  figure.chart { margin: 12px 0 4px; } figure.chart svg { display: block; width: 100%; height: auto; }
  .svg-dark { display: none; }
  @media (prefers-color-scheme: dark) { .svg-dark { display: block; } .svg-light { display: none; } }
  details { margin-top: 10px; border-top: 1px dashed var(--line); padding-top: 8px; }
  summary { cursor: pointer; font-size: 12.5px; font-weight: 600; color: var(--accent); }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; margin: 10px 0; font-size: 12.5px; } dt { color: var(--muted); } dd { margin: 0; }
  .label { font-size: 10.5px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: var(--muted); margin: 8px 0 4px; }
  pre { margin: 0; max-height: 260px; overflow: auto; white-space: pre-wrap; word-break: break-word; background: var(--panel2); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; font: 11.5px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
  .table-wrap { overflow-x: auto; margin-top: 10px; } table { border-collapse: collapse; width: 100%; font-size: 11.5px; }
  th, td { border: 1px solid var(--line); padding: 4px 8px; text-align: left; white-space: nowrap; } th { background: var(--panel2); color: var(--head); }
  footer { margin-top: 30px; padding-top: 14px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; }
  @media (max-width: 760px) { .grid { grid-template-columns: 1fr; } .card.wide { grid-column: auto; } }
  @media print { :root { color-scheme: light; } body { background: #fff; } .svg-dark { display: none !important; } .svg-light { display: block !important; }
    details { display: none; } .card { break-inside: avoid; } header.hero::after { display: none; } }
</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <div class="brand">
      <svg viewBox="0 0 64 64" aria-hidden="true"><defs><radialGradient id="g" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#8fe3ff"/><stop offset="100%" stop-color="#1167e8"/></radialGradient></defs><circle cx="32" cy="32" r="13" fill="url(#g)"/><ellipse cx="32" cy="32" rx="27" ry="8.5" fill="none" stroke="#4cc9ff" stroke-width="2.2" transform="rotate(-35 32 32)"/><ellipse cx="32" cy="32" rx="27" ry="8.5" fill="none" stroke="#9d7bff" stroke-width="1.4" opacity=".7" transform="rotate(35 32 32)"/><circle cx="53" cy="18" r="3.2" fill="#4cc9ff"/></svg>
      Global Mesh · Executive dashboard
    </div>
    <h1>${esc(d.name)}</h1>
    <div class="byline">${opts.author ? `Prepared by ${esc(opts.author)} · ` : ''}${esc(dateStr)} · ${d.cards.length} chart${d.cards.length === 1 ? '' : 's'} · Built with Ask Mesh on Snowflake</div>
    ${classes.length ? `<div class="legend">${classes.map((c) => `<span>${badge(c)} ${esc(DC[c].note)}</span>`).join('')}</div>` : ''}
  </header>
  ${
    opts.summary?.length
      ? `<section class="summary"><h3>Executive summary</h3><ul>${opts.summary.map((b) => `<li>${esc(b)}</li>`).join('')}</ul><div class="ai">Generated by Ask Mesh from the chart data below. Review before forwarding.</div></section>`
      : ''
  }
  <main class="grid">${cards.map(section).join('')}</main>
  <footer>
    Generated ${esc(now.toLocaleString())} from Global Mesh. Charts were produced by the Ask Mesh Cortex Agent (STRATOSIGNAL_MESH.AGENTS.ASK_MESH) over StratoSignal's reported results,
    Snowflake Marketplace data (Wingbits, OpenCelliD, Lloyd's List Intelligence, FEMA NRI, Ambee) and filings. Synthetic and forecast figures are labelled and are not company results.
  </footer>
</div>
</body>
</html>`;
}

/** One-click share: optional AI summary, build the self-contained HTML, download it. Returns the file name. */
export async function shareDashboard(d: Dashboard, prefs: { summary: boolean; author: string }) {
  let summary: string[] | null = null;
  if (prefs.summary && d.cards.length) {
    try {
      summary = await executiveSummary(d);
    } catch {
      summary = null; // Share still works without the summary.
    }
  }
  const html = await buildShareHtml(d, { summary, author: prefs.author });
  const name = `Global-Mesh-${slug(d.name)}-${new Date().toISOString().slice(0, 10)}.html`;
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { name, summarized: Boolean(summary?.length) };
}
