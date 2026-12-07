import { answerText } from './answerText';
import type { DataClass, MeshChart, MeshCitation, MeshMessage, MeshTable, VegaSpec } from './types';

/** Same-origin calls to the Ask Mesh server proxy (server/meshProxy.ts). No Snowflake credentials in the browser. */
async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? `Request failed (${r.status})`);
  return j as T;
}

export const meshApi = {
  health: () => fetch('/api/mesh/health').then((r) => r.json() as Promise<{ configured: boolean; agent: string; account: string | null; role: string | null }>),
  warm: () => fetch('/api/mesh/warm', { method: 'POST' }).then((r) => r.json() as Promise<{ ok: boolean; ms: number }>),
  createThread: () => post<{ thread_id: number }>('/api/mesh/thread', {}),
  sql: (sql: string) => post<{ columns: string[]; rows: Record<string, unknown>[]; refreshedAt: string }>('/api/mesh/sql', { sql }),
  summarize: (prompt: string) => post<{ text: string }>('/api/mesh/summarize', { prompt }),
};

const uid = () => Math.random().toString(36).slice(2, 10);

const STEP_LABEL: Record<string, string> = {
  cortex_analyst_text_to_sql: 'Writing SQL',
  system_agentic_semantic_context: 'Reading the semantic model',
  system_execute_sql: 'Querying Snowflake',
  cortex_search: 'Searching filings & documents',
  data_to_chart: 'Building chart',
  generic: 'Running forecast',
  server_skill: 'Preparing chart',
};

const TOOL_LABEL: Record<string, string> = {
  business_analyst: 'StratoSignal business data',
  operations_analyst: 'Marketplace operations data',
  mesh_docs_search: 'Filings & documents',
  forecast_subscribers: 'Subscriber forecast (ML)',
  data_to_chart: 'Chart',
};

export const toolLabel = (name: string, type: string) => TOOL_LABEL[name] ?? STEP_LABEL[type] ?? name;

/** SQL API JSON cells are strings; DATE is epoch days and TIMESTAMP_* is epoch seconds, so convert to ISO. */
function convertCell(v: unknown, type = ''): unknown {
  if (v === null || v === undefined) return null;
  const s = String(v);
  if (/fixed|real|float|number|decimal|int/i.test(type)) return Number(s);
  if (/^date$/i.test(type) && /^-?\d+$/.test(s)) return new Date(Number(s) * 86400000).toISOString().slice(0, 10);
  if (/^timestamp/i.test(type) && /^-?\d+(\.\d+)?(\s|$)/.test(s)) return new Date(parseFloat(s) * 1000).toISOString().replace('.000Z', 'Z');
  if (/boolean/i.test(type)) return s === 'true' || s === '1';
  return s;
}

function resultSetToTable(rs: { data?: unknown[][]; resultSetMetaData?: { rowType?: { name: string; type: string }[] } }, extra: Partial<MeshTable>): MeshTable {
  const cols = (rs.resultSetMetaData?.rowType ?? []).map((c) => c.name);
  const types = (rs.resultSetMetaData?.rowType ?? []).map((c) => c.type);
  const rows = (rs.data ?? []).slice(0, 2000).map((r) =>
    Object.fromEntries((r as (string | null)[]).map((v, i) => [cols[i], convertCell(v, types[i])])),
  );
  return { id: uid(), columns: cols, rows, ...extra };
}

/** Pulls the trailing "Follow-ups:" block and "Sources:" line out of the agent text so they render as chips and a footer. */
export function splitAnswer(text: string) {
  let body = text;
  const followUps: string[] = [];
  const m = body.match(/\n\s*\**\s*Follow[- ]?ups?\s*:?\s*\**\s*:?\s*\n((?:\s*(?:[-*•]|\d+\.)\s+.+\n?)+)\s*$/i);
  if (m) {
    for (const line of m[1].split('\n')) {
      const q = line.replace(/^\s*(?:[-*•]|\d+\.)\s+/, '').trim();
      if (q) followUps.push(q.replace(/^\*\*|\*\*$/g, ''));
    }
    body = body.slice(0, m.index).trimEnd();
  }
  let sources: string | undefined;
  const s = body.match(/\n\s*\**Sources?:?\**:?\s*(.+)\s*$/i);
  if (s) {
    sources = s[1].replace(/\*\*/g, '').trim();
    body = body.slice(0, s.index).trimEnd();
  }
  return { body: body.trim(), followUps, sources };
}

export function chartTitle(spec: VegaSpec, fallback = 'Chart') {
  const t = spec.title;
  if (typeof t === 'string') return t;
  if (t && typeof t.text === 'string') return t.text;
  if (t && Array.isArray(t.text)) return t.text.join(' ');
  return fallback;
}

/** Field names of the inline data a chart was drawn from. */
export function specFields(spec: VegaSpec): string[] {
  const rows = Array.isArray(spec?.data?.values) ? spec.data.values : [];
  return rows.length ? Object.keys(rows[0]) : [];
}

/**
 * One answer can run several queries; pick the SQL that produced this chart's data. A query qualifies when it
 * mentions every chart field; among those, prefer the one that aliases more of them (`AS field`), then the later one.
 * `exact` is false when no query covers every field (best partial match returned).
 */
export function sqlForSpec(spec: VegaSpec, sqls: string[]): { sql?: string; exact: boolean } {
  const fields = specFields(spec).map((f) => f.toLowerCase().replace(/[^a-z0-9_]/g, ''));
  if (!sqls.length) return { exact: false };
  if (!fields.length) return { sql: sqls[sqls.length - 1], exact: false };
  let best: { sql?: string; cover: number; alias: number } = { cover: -1, alias: -1 };
  for (const q of sqls) {
    const lq = q.toLowerCase().replace(/\/\*[\s\S]*?\*\//g, '');
    const cover = fields.filter((f) => new RegExp(`(^|[^a-z0-9_])${f}([^a-z0-9_]|$)`).test(lq)).length;
    const alias = fields.filter((f) => new RegExp(`\\bas\\s+"?${f}"?([^a-z0-9_]|$)`).test(lq)).length;
    if (cover > best.cover || (cover === best.cover && alias >= best.alias)) best = { sql: q, cover, alias };
  }
  return { sql: best.sql, exact: best.cover === fields.length };
}

export function dataClassesFor(text: string, sql?: string): DataClass[] {
  const out = new Set<DataClass>();
  const s = `${text} ${sql ?? ''}`;
  if (/reported/i.test(s) || /STRATOSIGNAL_MESH\.CORE\.(REVENUE|QUARTERLY|SUBSCRIBERS|MILESTONES)/i.test(s)) out.add('REPORTED');
  if (/marketplace/i.test(s) || /STRATOSIGNAL_MESH\.MKT\./i.test(s)) out.add('MARKETPLACE');
  if (/synthetic/i.test(s) || /STRATOSIGNAL_MESH\.SYNTH\./i.test(s)) out.add('SYNTHETIC');
  if (/forecast/i.test(s)) out.add('FORECAST');
  return [...out];
}

type Patch = (m: MeshMessage) => MeshMessage;

/**
 * Streams one agent turn. Calls onPatch with immutable updates to the assistant message and resolves with the
 * assistant message id (for the next turn's parent_message_id).
 */
export async function streamAgent(opts: {
  threadId: number | null;
  parentId: number;
  text: string;
  signal: AbortSignal;
  onPatch: (p: Patch) => void;
}): Promise<number | null> {
  const res = await fetch('/api/mesh/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ thread_id: opts.threadId, parent_message_id: opts.parentId, text: opts.text }),
    signal: opts.signal,
  });
  if (!res.ok || !res.body) {
    const j = await res.json().catch(() => ({}));
    throw new Error((j as { error?: string }).error ?? `Ask Mesh is unavailable (${res.status})`);
  }

  const texts = new Map<number, string>();
  const sqlByQuery = new Map<string, string>();
  const allSql: string[] = [];
  let lastSql: string | undefined;
  let assistantId: number | null = null;
  const citations = new Map<string, MeshCitation>();

  // Text written before a tool call is the model narrating or drafting ("Let me run..."). It is hidden from the answer and
  // the latest short block is shown as the live status line; the final `response` event decides what the answer is.
  const narration = new Set<number>();
  const NARRATION_MAX = 400;
  const setText = () => {
    const joined = [...texts.entries()]
      .filter(([i]) => !narration.has(i))
      .sort((a, b) => a[0] - b[0])
      .map(([, t]) => t.replace(/<\/?answer>/g, ''))
      .join('\n\n');
    opts.onPatch((m) => ({ ...m, text: joined }));
  };
  const markNarration = () => {
    let latest = '';
    for (const [i, t] of texts) {
      if (narration.has(i)) continue;
      narration.add(i);
      if (t.trim().length < NARRATION_MAX) latest = t.trim();
    }
    if (latest) {
      setText();
      opts.onPatch((m) => ({ ...m, statusText: latest.slice(0, 140) }));
    }
  };
  const addCitation = (a: { doc_id?: string; doc_title?: string; text?: string }) => {
    const key = a.doc_id ?? a.doc_title ?? '';
    if (!key || citations.has(key)) return;
    const synthetic = (a.doc_id ?? '').startsWith('synthetic://');
    citations.set(key, { title: a.doc_title ?? key, url: synthetic ? undefined : a.doc_id, synthetic, snippet: a.text?.slice(0, 400) });
    opts.onPatch((m) => ({ ...m, citations: [...citations.values()] }));
  };

  const handle = (ev: string, d: Record<string, unknown>) => {
    switch (ev) {
      case 'response.status':
        opts.onPatch((m) => ({ ...m, statusText: String(d.message ?? '') }));
        break;
      case 'response.tool_use': {
        markNarration();
        const type = String(d.type);
        const name = String(d.name);
        const input = d.input as { sql?: string } | undefined;
        if (input?.sql) lastSql = input.sql;
        opts.onPatch((m) => ({ ...m, steps: [...m.steps, { id: String(d.tool_use_id), name, type, status: 'running', label: toolLabel(name, type) }] }));
        break;
      }
      case 'response.tool_result': {
        const id = String(d.tool_use_id);
        const ok = d.status !== 'error';
        const j = ((d.content as { json?: Record<string, unknown> }[] | undefined)?.[0]?.json ?? {}) as Record<string, unknown>;
        if (typeof j.sql === 'string') {
          lastSql = j.sql;
          if (!allSql.includes(j.sql)) allSql.push(j.sql);
          if (typeof j.query_id === 'string') sqlByQuery.set(j.query_id, j.sql);
          opts.onPatch((m) => ({ ...m, sqls: m.sqls.includes(j.sql as string) ? m.sqls : [...m.sqls, j.sql as string] }));
        }
        if (Array.isArray(j.search_results)) for (const r of j.search_results as { doc_id?: string; doc_title?: string; text?: string }[]) addCitation(r);
        opts.onPatch((m) => ({ ...m, steps: m.steps.map((s) => (s.id === id ? { ...s, status: ok ? 'done' : 'error' } : s)) }));
        break;
      }
      case 'response.table': {
        const rs = d.result_set as Parameters<typeof resultSetToTable>[0];
        const qid = d.query_id as string | undefined;
        const t = resultSetToTable(rs, { title: d.title as string | undefined, queryId: qid, sql: (qid && sqlByQuery.get(qid)) || lastSql });
        opts.onPatch((m) => ({ ...m, tables: [...m.tables, t] }));
        break;
      }
      case 'response.chart': {
        try {
          const spec = JSON.parse(String(d.chart_spec)) as VegaSpec;
          const m = sqlForSpec(spec, allSql.length ? allSql : lastSql ? [lastSql] : []);
          const chart: MeshChart = { id: uid(), spec, title: chartTitle(spec), sql: m.sql, sqlExact: m.exact };
          opts.onPatch((m) => ({ ...m, charts: [...m.charts, chart] }));
        } catch {
          /* malformed spec: skip */
        }
        break;
      }
      case 'response.text.delta': {
        const i = Number(d.content_index ?? 0);
        texts.set(i, (texts.get(i) ?? '') + String(d.text ?? ''));
        setText();
        break;
      }
      case 'response.text': {
        texts.set(Number(d.content_index ?? 0), String(d.text ?? ''));
        for (const a of (d.annotations as { doc_id?: string; doc_title?: string; text?: string }[] | undefined) ?? []) addCitation(a);
        setText();
        break;
      }
      case 'response.text.annotation':
        addCitation((d.annotation ?? {}) as { doc_id?: string; doc_title?: string });
        break;
      case 'response.suggested_queries': {
        const qs = ((d.suggested_queries as { query?: string }[] | undefined) ?? []).map((q) => q.query ?? '').filter(Boolean);
        if (qs.length) opts.onPatch((m) => ({ ...m, followUps: m.followUps.length ? m.followUps : qs }));
        break;
      }
      case 'metadata': {
        const md = d.metadata as { role?: string; message_id?: number } | undefined;
        if (md?.role === 'assistant' && md.message_id) assistantId = md.message_id;
        break;
      }
      case 'response': {
        const md = d.metadata as { assistant_message_id?: number } | undefined;
        if (md?.assistant_message_id) assistantId = md.assistant_message_id;
        const content = (d.content as { type: string; text?: string }[] | undefined) ?? [];
        const finalText = answerText(content);
        if (finalText) {
          texts.clear();
          narration.clear();
          texts.set(0, finalText);
          setText();
        }
        break;
      }
      case 'error':
        throw new Error(String(d.message ?? 'Agent error'));
      default:
        break;
    }
  };

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const raw = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = raw.match(/^event: ?(.*)$/m)?.[1]?.trim();
      const data = raw
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.replace(/^data: ?/, ''))
        .join('\n');
      if (!ev || !data) continue;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(data);
      } catch {
        continue;
      }
      handle(ev, parsed);
    }
  }
  return assistantId;
}
