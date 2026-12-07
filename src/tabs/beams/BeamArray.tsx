import { useMemo } from 'react';
import * as THREE from 'three';
import { BEAMS_PER_SAT, BEAM_LAYOUT, type BeamEngine } from '@/engines/beams';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';

const tmp = new THREE.Color();
export const beamHex = (engine: BeamEngine, g: number) => `#${tmp.setRGB(engine.color[g * 3], engine.color[g * 3 + 1], engine.color[g * 3 + 2], THREE.LinearSRGBColorSpace).getHexString()}`;

/**
 * One satellite's 48-beam Main Mission Antenna pattern as seen from above (direction of travel up), colored by the active layer.
 * Dashed = blanked. Click a beam to focus it on the globe.
 */
export function BeamArray({
  engine,
  row,
  focus,
  onPick,
  describe,
  size = 300,
}: {
  engine: BeamEngine;
  row: number;
  focus: number | null;
  onPick?: (g: number) => void;
  describe?: (g: number) => [string, string][];
  size?: number;
  version?: number;
}) {
  const R = size / 2 - 14;
  const scale = R / 20.5;
  const beams = useMemo(
    () =>
      BEAM_LAYOUT.map((L) => {
        const ph = (L.az * Math.PI) / 180;
        const x = -Math.sin(ph) * L.ring * scale;
        const y = -Math.cos(ph) * L.ring * scale;
        const rot = (Math.atan2(y, x) * 180) / Math.PI;
        return { L, x, y, rot, rx: L.rad * L.stretch * scale * 0.94, ry: L.rad * scale * 0.94 };
      }),
    [scale],
  );
  return (
    <svg viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`} width="100%" className="block select-none" style={{ maxWidth: size }}>
      <defs>
        <filter id="ba-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="3.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <radialGradient id="ba-bg">
          <stop offset="0%" stopColor="#4cc9ff" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#4cc9ff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle r={R + 8} fill="url(#ba-bg)" />
      {[2.6, 7, 12, 17].map((r) => (
        <circle key={r} r={r * scale} fill="none" stroke="rgba(140,180,255,0.1)" strokeDasharray="2 4" />
      ))}
      <circle r={20 * scale} fill="none" stroke="rgba(140,180,255,0.22)" />
      {[0, 120, 240].map((a) => {
        const ph = (a * Math.PI) / 180;
        return <line key={a} x1={0} y1={0} x2={-Math.sin(ph) * 20 * scale} y2={-Math.cos(ph) * 20 * scale} stroke="rgba(140,180,255,0.16)" />;
      })}
      {beams.map(({ L, x, y, rot, rx, ry }) => {
        const g = row * BEAMS_PER_SAT + (L.id - 1);
        const off = engine.blanked[g] === 1;
        const fault = engine.fault[g] === 1;
        const c = fault ? '#ff4d6a' : beamHex(engine, g);
        const isF = focus === g;
        return (
          <g
            key={L.id}
            transform={`translate(${x} ${y}) rotate(${rot})`}
            className="cursor-pointer"
            onClick={() => onPick?.(g)}
            onMouseEnter={() => showTip(<TipBody title={`Beam ${L.id} · tier ${L.tier}`} accent={c} rows={[['Panel', `MMA ${L.panel + 1}`], ['State', off ? 'Blanked (overlap)' : fault ? 'Element dropouts' : 'Active'], ...(describe?.(g) ?? [])]} foot="Click to focus this beam on the globe" />)}
            onMouseLeave={hideTip}
          >
            <ellipse
              rx={rx}
              ry={ry}
              fill={off ? 'transparent' : c}
              fillOpacity={off ? 0 : isF ? 0.55 : 0.28}
              stroke={isF ? '#fff' : off ? 'rgba(150,175,220,0.45)' : c}
              strokeWidth={isF ? 2 : 1.2}
              strokeDasharray={off ? '3 3' : undefined}
              filter={off ? undefined : 'url(#ba-glow)'}
            >
              {fault && <animate attributeName="fill-opacity" values="0.15;0.75;0.15" dur="0.9s" repeatCount="indefinite" />}
            </ellipse>
            <text transform={`rotate(${-rot})`} textAnchor="middle" dominantBaseline="central" className="mono" fontSize={L.tier === 1 ? 9.5 : 8.5} fill={off ? '#5c6f92' : '#eaf2ff'} fontWeight={L.tier === 1 || isF ? 700 : 500}>
              {L.id}
            </text>
          </g>
        );
      })}
      <g transform={`translate(0 ${-R - 4})`}>
        <path d="M -5 4 L 0 -3 L 5 4" fill="none" stroke="#8fe3ff" strokeWidth={1.4} />
      </g>
      <text x={0} y={R + 11} textAnchor="middle" fontSize={8.5} fill="#7f93b8" className="mono">
        ↑ direction of travel · 3 panels × 16 beams
      </text>
    </svg>
  );
}
