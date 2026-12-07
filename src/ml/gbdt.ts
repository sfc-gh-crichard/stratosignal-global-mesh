// In-browser scorer for XGBoost models trained and registered in Snowflake (STRATOSIGNAL_MESH.ML, see scripts/ml/).
// Exact same trees as the Model Registry version, so a slider move is scored in microseconds with no round trip;
// "Verify in Snowflake" (/api/ml/score) runs MODEL(...)!PREDICT_PROBA live to show the two agree (scripts/ml/05_parity.mjs).
// No app imports: Node runs this file directly for the parity check.

export interface FlatTree {
  f: number[]; // feature index, -1 = leaf
  t: number[]; // split threshold, or leaf value
  y: number[]; // child when x < t
  n: number[]; // child otherwise
  m: number[]; // child when the feature is missing (NaN)
}

export interface GbdtModel {
  key: string;
  model: string; // fully qualified Model Registry name
  version: string;
  kind: 'clf' | 'reg';
  features: string[];
  base_score: number;
  trees: FlatTree[];
  importance: Record<string, number>;
  medians: Record<string, number>;
  metrics: Record<string, number>;
  comment: string;
  trained_on: string;
}

export type Row = Record<string, number>;

/** Feature vector in model order; xgboost compares in float32, so values are rounded the same way. */
export function vector(m: GbdtModel, row: Row): Float64Array {
  const x = new Float64Array(m.features.length);
  for (let i = 0; i < m.features.length; i++) {
    const v = row[m.features[i]];
    x[i] = v === undefined || Number.isNaN(v) ? NaN : Math.fround(v);
  }
  return x;
}

/** Raw margin for a feature vector already in model order. */
export function marginOf(m: GbdtModel, x: ArrayLike<number>): number {
  let s = m.kind === 'clf' ? Math.log(m.base_score / (1 - m.base_score)) : m.base_score;
  for (const t of m.trees) {
    let i = 0;
    while (t.f[i] >= 0) {
      const v = x[t.f[i]];
      i = Number.isNaN(v) ? t.m[i] : v < t.t[i] ? t.y[i] : t.n[i];
    }
    s += t.t[i];
  }
  return s;
}

/** P(class 1) for classifiers, the predicted value for regressors. */
export function predictVec(m: GbdtModel, x: ArrayLike<number>): number {
  const s = marginOf(m, x);
  return m.kind === 'clf' ? 1 / (1 + Math.exp(-s)) : s;
}

export const predict = (m: GbdtModel, row: Row) => predictVec(m, vector(m, row));

/**
 * What-if drivers: the change in prediction when each feature alone is reset to its training median. Positive means
 * this setting pushes the prediction up versus a typical day. Cheap (features x trees) and easy to read in a demo.
 */
export function drivers(m: GbdtModel, row: Row): { feature: string; delta: number }[] {
  const base = predict(m, row);
  return m.features
    .map((f) => ({ feature: f, delta: base - predict(m, { ...row, [f]: m.medians[f] }) }))
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}
