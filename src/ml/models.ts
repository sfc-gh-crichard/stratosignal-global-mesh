import { useJson } from '@/lib/data';
import type { GbdtModel } from './gbdt';

export type ModelKey = 'launch' | 'hurricane' | 'restore' | 'quake';

/** Exported Snowflake Model Registry trees (scripts/ml/04_export.mjs). */
export const useModel = (key: ModelKey) => useJson<GbdtModel>(`/data/ml/${key}.json`).data;

export interface VerifyResult {
  values: number[];
  queryId: string;
  ms: number;
  model: string;
  version: string;
}

/** Runs the registered model live in Snowflake (server/mlApi.mjs). Rows must be inside the server's feature ranges. */
export async function verifyInSnowflake(key: ModelKey, rows: Record<string, number>[]): Promise<VerifyResult> {
  const r = await fetch('/api/ml/score', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: key, rows }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Scoring failed (${r.status})`);
  return body as VerifyResult;
}
