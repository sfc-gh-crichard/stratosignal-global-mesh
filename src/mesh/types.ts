export type DataClass = 'REPORTED' | 'MARKETPLACE' | 'SYNTHETIC' | 'FORECAST';

// Vega-Lite specs come back from the agent as JSON; keep them loosely typed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type VegaSpec = Record<string, any>;

export interface MeshStep {
  id: string;
  name: string;
  type: string;
  status: 'running' | 'done' | 'error';
  label: string;
}

export interface MeshTable {
  id: string;
  title?: string;
  columns: string[];
  rows: Record<string, unknown>[];
  queryId?: string;
  sql?: string;
}

export interface MeshChart {
  id: string;
  title: string;
  spec: VegaSpec;
  sql?: string;
  /** False when no query in the answer covered every chart field (sql is the closest match). */
  sqlExact?: boolean;
}

export interface MeshCitation {
  title: string;
  url?: string;
  synthetic: boolean;
  snippet?: string;
}

export interface MeshMessage {
  id: string;
  role: 'user' | 'assistant';
  /** What the user sees (user turns exclude the injected page/dashboard context). */
  text: string;
  contextLabel?: string;
  status: 'streaming' | 'done' | 'error' | 'cancelled';
  statusText?: string;
  steps: MeshStep[];
  charts: MeshChart[];
  tables: MeshTable[];
  citations: MeshCitation[];
  followUps: string[];
  sources?: string;
  sqls: string[];
  error?: string;
  createdAt: number;
  durationMs?: number;
}

export interface DashboardCard {
  id: string;
  title: string;
  note: string;
  question: string;
  spec: VegaSpec;
  sql?: string;
  sqlExact?: boolean;
  sources?: string;
  dataClasses: DataClass[];
  size: 'normal' | 'wide';
  createdAt: number;
  refreshedAt?: number;
}

export interface Dashboard {
  id: string;
  name: string;
  createdAt: number;
  cards: DashboardCard[];
}
