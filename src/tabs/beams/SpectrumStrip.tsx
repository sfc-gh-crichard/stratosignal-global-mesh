import { useEffect, useRef } from 'react';
import type { BeamEngine } from '@/engines/beams';
import { SPECTRUM } from './data';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';

const F0 = 1609.6;
const F1 = 1628.4;
const W = 272;
const BAND_H = 15;
const WF_H = 74;

/**
 * Animated L-band waterfall, 1610–1628 MHz. Each row is one 90 ms TDMA frame: StratoSignal channel occupancy flickers with the focused
 * beam's load; interference and intermod effects appear when the focused beam is affected.
 */
export function SpectrumStrip({ engine, beam }: { engine: BeamEngine; beam: number | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const beamRef = useRef(beam);
  beamRef.current = beam;
  const info = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = W * dpr;
    cv.height = (BAND_H + WF_H) * dpr;
    const ctx = cv.getContext('2d')!;
    ctx.scale(dpr, dpr);
    const fx = (f: number) => ((f - F0) / (F1 - F0)) * W;
    const row = ctx.createImageData(Math.round(W * dpr), Math.max(1, Math.round(2 * dpr)));
    let last = 0;
    let raf = 0;
    let frame = 0;

    // band header
    const drawBands = () => {
      ctx.clearRect(0, 0, W, BAND_H);
      for (const b of SPECTRUM) {
        if (b.id === 'ras') continue;
        const x0 = fx(b.from);
        const x1 = fx(b.to);
        ctx.fillStyle = b.color + (b.id === 'iri' ? 'cc' : '88');
        ctx.fillRect(x0, 2, x1 - x0 - 0.5, BAND_H - 4);
      }
      // RAS hatch
      const r0 = fx(1610.6);
      const r1 = fx(1613.8);
      ctx.save();
      ctx.beginPath();
      ctx.rect(r0, 2, r1 - r0, BAND_H - 4);
      ctx.clip();
      ctx.strokeStyle = '#c9b6ff';
      ctx.lineWidth = 1;
      for (let x = r0 - 20; x < r1 + 20; x += 4) {
        ctx.beginPath();
        ctx.moveTo(x, BAND_H);
        ctx.lineTo(x + 12, 0);
        ctx.stroke();
      }
      ctx.restore();
      ctx.strokeStyle = '#9d7bff';
      ctx.strokeRect(r0 + 0.5, 2.5, r1 - r0 - 1, BAND_H - 5);
      // paging / PNT channel
      ctx.fillStyle = '#ffd36b';
      ctx.fillRect(fx(1626.0), 1, fx(1626.5) - fx(1626.0), BAND_H - 2);
      ctx.font = '600 8px JetBrains Mono Variable, monospace';
      ctx.fillStyle = '#eaf2ff';
      ctx.textBaseline = 'middle';
      ctx.fillText('GLOBALSTAR', fx(1614.1), BAND_H / 2);
      ctx.fillText('STRATOSIGNAL 7.775 MHz', fx(1619.4), BAND_H / 2);
      ctx.fillStyle = '#1a1030';
      ctx.fillText('RAS', fx(1611.5), BAND_H / 2);
    };
    drawBands();

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 90) return;
      last = now;
      frame++;
      const g = beamRef.current;
      const occ = g !== null && g >= 0 ? Math.min(1.1, engine.occ[g]) : engine.stats.avgOcc;
      const flag = g !== null && g >= 0 ? engine.rf[g] : 0;
      const off = g !== null && g >= 0 && engine.blanked[g] === 1;
      // scroll waterfall down by 2px
      ctx.drawImage(cv, 0, BAND_H * dpr, cv.width, (WF_H - 2) * dpr, 0, BAND_H + 2, W, WF_H - 2);
      const d = row.data;
      const pw = row.width;
      const burst = flag === 2 && frame % 6 < 3;
      for (let px = 0; px < pw; px++) {
        const f = F0 + (px / pw) * (F1 - F0);
        let r = 6;
        let gg = 12;
        let b = 26;
        const n = Math.random();
        if (f >= 1610 && f < 1617.775) {
          // Globalstar CDMA: smooth moderate floor
          const v = 30 + n * 22;
          r = v * 0.35;
          gg = v * 0.7;
          b = v * 1.2;
        }
        if (f >= 1617.775 && f < 1618.725) {
          const v = n < 0.4 + occ * 0.3 ? 120 : 30;
          r = v;
          gg = v * 0.72;
          b = v * 0.25;
        }
        if (f >= 1618.725 && f < 1626.0) {
          // 41.67 kHz FDMA channels × TDMA: occupied channels light up per frame
          const ch = Math.floor((f - 1618.725) / 0.04167);
          const seed = Math.sin(ch * 91.7 + frame * 0.37) * 43758.5;
          const on = !off && seed - Math.floor(seed) < occ * 0.95;
          const v = on ? 150 + n * 105 : 18 + n * 16;
          r = v * 0.3;
          gg = v * 0.82;
          b = v;
        }
        if (f >= 1626.0 && f < 1626.5) {
          const v = 200 + n * 55;
          r = v;
          gg = v * 0.82;
          b = v * 0.38;
        }
        if (f >= 1626.5) {
          const v = 40 + 70 * Math.min(1, (f - 1626.5) / 1.2) + n * 18 + (flag === 3 ? 50 : 0);
          r = v * 0.55;
          gg = v * 0.6;
          b = v * 0.75;
        }
        if (flag === 3 && f > 1625.2 && f < 1626.5) {
          const v = 70 * ((f - 1625.2) / 1.3) * (0.6 + n * 0.6);
          r += v;
          gg += v * 0.6;
        }
        if (flag === 1 && f > 1612 && f < 1626.5) {
          // raised noise floor from broadband jammers
          const v = 40 + n * 50;
          r += v;
          gg += v * 0.45;
        }
        if (burst && f >= 1610 && f < 1626.5) {
          const v = n * 120;
          r += v * 0.9;
          gg += v * 0.35;
          b += v;
        }
        if (flag === 4 && Math.abs(f - 1612.2) < 0.06) {
          r += 140;
          gg += 90;
          b += 255;
        }
        for (let yy = 0; yy < row.height; yy++) {
          const o = (yy * pw + px) * 4;
          d[o] = Math.min(255, r);
          d[o + 1] = Math.min(255, gg);
          d[o + 2] = Math.min(255, b);
          d[o + 3] = 255;
        }
      }
      ctx.putImageData(row, 0, BAND_H * dpr);
      if (info.current) {
        const txt = off ? 'Beam blanked: no carriers' : `${Math.round(occ * 100)}% of channels busy`;
        const extra = flag === 2 ? ' · BDMSS uplink bursts' : flag === 1 ? ' · jammer noise floor' : flag === 3 ? ' · adjacent-band shelf' : flag === 4 ? ' · intermod spur at 1612' : '';
        info.current.textContent = txt + extra;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [engine]);

  const onMove = (e: React.MouseEvent) => {
    const rect = (e.target as HTMLElement).getBoundingClientRect();
    const f = F0 + ((e.clientX - rect.left) / rect.width) * (F1 - F0);
    const hit = (f >= 1610.6 && f <= 1613.8 ? SPECTRUM.find((s) => s.id === 'ras') : SPECTRUM.find((s) => s.id !== 'ras' && f >= s.from && f < s.to)) ?? null;
    if (!hit) return hideTip();
    showTip(
      <TipBody
        title={hit.label}
        accent={hit.color}
        rows={[
          ['Band', `${hit.from.toFixed(3)}–${(hit.id === 'ligado' ? 1645.5 : hit.to).toFixed(3)} MHz`],
          ['User', hit.who],
          ['At cursor', `${f.toFixed(2)} MHz`],
        ]}
        foot={hit.note}
      />,
    );
  };

  return (
    <div>
      <canvas ref={ref} style={{ width: W, height: BAND_H + WF_H }} className="block w-full rounded-md" onMouseMove={onMove} onMouseLeave={hideTip} />
      <div className="mono relative mt-1 h-3 text-[9px] text-slate-500">
        {[1610, 1614, 1618, 1622, 1626].map((f) => (
          <span key={f} className="absolute -translate-x-1/2" style={{ left: `${((f - F0) / (F1 - F0)) * 100}%` }}>
            {f}
          </span>
        ))}
        <span className="absolute right-0">MHz</span>
      </div>
      <div ref={info} className="mono mt-0.5 truncate text-[10px] text-iri-300" />
    </div>
  );
}
