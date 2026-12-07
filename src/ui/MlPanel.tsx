import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Brain, CheckCircle2, Database, Loader2, XCircle } from 'lucide-react';
import { drivers, predict, type GbdtModel, type Row } from '@/ml/gbdt';
import { verifyInSnowflake, type ModelKey, type VerifyResult } from '@/ml/models';
import { SimBadge } from '@/ui/Sources';

const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;

/**
 * Snowflake ML read-out: the in-browser prediction, what is driving it, the model's holdout metrics and a live
 * "Verify in Snowflake" check against the registered model version.
 */
export function MlPanel({
  modelKey,
  model,
  row,
  labels,
  title,
  value,
  format = pct,
  color = '#4cc9ff',
  children,
  verifyRows,
  verifyLabel,
  baselineLabel = 'vs a typical day',
}: {
  modelKey: ModelKey;
  model: GbdtModel;
  row: Row;
  labels: Record<string, string>;
  title: ReactNode;
  /** Headline value; defaults to the model's prediction for `row`. */
  value?: number;
  format?: (v: number) => string;
  color?: string;
  children?: ReactNode;
  /** Rows to send to Snowflake (default: [row]); the first is compared with the browser score. */
  verifyRows?: () => Row[];
  verifyLabel?: string;
  /** What the driver deltas compare against (each feature reset to its training median). */
  baselineLabel?: string;
}) {
  const p = useMemo(() => predict(model, row), [model, row]);
  const shown = value ?? p;
  const top = useMemo(() => drivers(model, row).slice(0, 3), [model, row]);
  const [state, setState] = useState<{ busy: boolean; t0: number; res?: VerifyResult; err?: string; local?: number[] }>({ busy: false, t0: 0 });
  const [, tick] = useState(0);
  const timer = useRef<number>(0);
  useEffect(() => () => clearInterval(timer.current), []);

  // A result is stale once the settings move away from what was verified.
  const rowKey = JSON.stringify(row);
  const verifiedKey = useRef('');
  const stale = state.res && verifiedKey.current !== rowKey;

  const verify = async () => {
    const rows = verifyRows?.() ?? [row];
    verifiedKey.current = rowKey;
    setState({ busy: true, t0: performance.now(), local: rows.map((r) => predict(model, r)) });
    timer.current = window.setInterval(() => tick((x) => x + 1), 250);
    try {
      const res = await verifyInSnowflake(modelKey, rows);
      setState((s) => ({ ...s, busy: false, res }));
    } catch (e) {
      setState((s) => ({ ...s, busy: false, err: (e as Error).message }));
    } finally {
      clearInterval(timer.current);
    }
  };

  const gap = state.res && state.local ? Math.max(...state.res.values.map((v, i) => Math.abs(v - state.local![i]) / (model.kind === 'reg' ? Math.max(1, Math.abs(v)) : 1))) : null;
  const metrics = model.kind === 'clf' ? `AUC ${model.metrics.auc} · acc ${(model.metrics.accuracy * 100).toFixed(0)}%` : `R² ${model.metrics.r2} · MAE ${model.metrics.mae_hours} h`;
  const maxImp = Math.max(...Object.values(model.importance));

  return (
    <div className="rounded-lg border border-white/8 bg-white/[0.025] p-2.5">
      <div className="flex items-center justify-between">
        <div className="label flex items-center gap-1.5 text-snow">
          <Brain size={11} /> Snowflake ML
        </div>
        <SimBadge />
      </div>
      <div className="mt-1 flex items-end justify-between gap-2">
        <div>
          <div className="text-[11px] text-slate-400">{title}</div>
          <div className="mono text-[26px] font-semibold leading-none" style={{ color, textShadow: `0 0 18px ${color}66` }}>
            {format(shown)}
          </div>
        </div>
        <div className="text-right text-[9.5px] leading-tight text-slate-500">
          <div className="mono text-slate-400">{model.model.split('.').pop()}</div>
          <div>{model.version} · {metrics}</div>
        </div>
      </div>
      {children}
      <div className="mt-2">
        <div className="mb-0.5 text-[9.5px] uppercase tracking-wider text-slate-500">Driving this {model.kind === 'clf' ? 'prediction' : 'estimate'} ({baselineLabel})</div>
        {top.map((d) => {
          const w = Math.min(100, (Math.abs(d.delta) / (model.kind === 'clf' ? 0.5 : Math.max(1, Math.abs(p)))) * 100);
          const up = d.delta > 0;
          return (
            <div key={d.feature} className="flex items-center gap-2 text-[10.5px]">
              <span className="w-[92px] truncate text-slate-300">{labels[d.feature] ?? d.feature}</span>
              <div className="relative h-1.5 flex-1 rounded-full bg-white/5">
                <div className="absolute top-0 h-1.5 rounded-full" style={{ left: up ? '50%' : `${50 - w / 2}%`, width: `${w / 2}%`, background: up ? '#ff4d6a' : '#23e5a0' }} />
                <div className="absolute left-1/2 top-[-2px] h-[10px] w-px bg-white/25" />
              </div>
              <span className="mono w-[44px] text-right" style={{ color: up ? '#ff8a9c' : '#7cf0c4' }}>
                {up ? '+' : '−'}
                {model.kind === 'clf' ? `${Math.abs(d.delta * 100).toFixed(0)}pt` : `${Math.abs(d.delta).toFixed(0)}h`}
              </span>
            </div>
          );
        })}
      </div>
      <details className="mt-1.5 text-[10.5px] text-slate-400">
        <summary className="cursor-pointer select-none text-slate-500 hover:text-slate-300">Feature importance · how it was trained</summary>
        <div className="mt-1 space-y-0.5">
          {model.features.map((f) => (
            <div key={f} className="flex items-center gap-2">
              <span className="w-[92px] truncate">{labels[f] ?? f}</span>
              <div className="h-1 flex-1 rounded-full bg-white/5">
                <div className="h-1 rounded-full bg-snow" style={{ width: `${(model.importance[f] / maxImp) * 100}%` }} />
              </div>
            </div>
          ))}
          <p className="pt-1 leading-snug text-slate-500">
            XGBoost trained by <span className="mono">CALL STRATOSIGNAL_MESH.ML.TRAIN_SCENARIO_MODELS()</span> on {model.trained_on.split('.').pop()} ({model.metrics.train_rows?.toLocaleString()} rows; {model.metrics.test_rows?.toLocaleString()} held out), logged to the Model Registry as <span className="mono">{model.model}</span> {model.version}. {model.comment}
          </p>
        </div>
      </details>
      <button
        onClick={verify}
        disabled={state.busy}
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md bg-snow/15 py-1.5 text-[11.5px] font-semibold text-snow transition hover:bg-snow/25 disabled:opacity-70"
        title={`Runs SELECT MODEL(${model.model}, ${model.version})!${model.kind === 'clf' ? 'PREDICT_PROBA' : 'PREDICT'}(...) on the warehouse`}
      >
        {state.busy ? <Loader2 size={12} className="animate-spin" /> : <Database size={12} />}
        {state.busy ? `Scoring in Snowflake… ${((performance.now() - state.t0) / 1000).toFixed(1)}s` : verifyLabel ?? 'Verify in Snowflake'}
      </button>
      {state.busy && (
        <div className="mt-1 text-[10px] leading-snug text-slate-500">
          Usually 15–25 s: the warehouse starts the model's Python runtime for each query. The prediction above is already the same model, scored in your browser.
        </div>
      )}
      {state.err && (
        <div className="mt-1 flex items-start gap-1 text-[10.5px] text-bad">
          <XCircle size={11} className="mt-0.5 shrink-0" /> {state.err}
        </div>
      )}
      {state.res && gap !== null && (
        <div className={`mt-1 rounded-md px-2 py-1 text-[10.5px] leading-snug ${stale ? 'opacity-50' : ''}`} style={{ background: gap < 1e-4 ? '#23e5a014' : '#ffb64814' }}>
          <div className="flex items-center gap-1 font-semibold" style={{ color: gap < 1e-4 ? '#23e5a0' : '#ffb648' }}>
            <CheckCircle2 size={11} /> Snowflake {format(state.res.values[0])} · browser {format(state.local![0])} {gap < 1e-4 ? '· match' : `· gap ${gap.toExponential(1)}`}
            {state.res.values.length > 1 && <span className="font-normal text-slate-400">({state.res.values.length} rows)</span>}
          </div>
          <div className="mono truncate text-slate-500" title={state.res.queryId}>
            query {state.res.queryId} · {(state.res.ms / 1000).toFixed(1)}s{stale ? ' · settings changed since' : ''}
          </div>
        </div>
      )}
    </div>
  );
}
