import { ArrowUp, Crosshair, ExternalLink, Radio } from 'lucide-react';
import { PresetPicker, Slider } from '@/ui/kit';
import { compass } from './cells';
import { BEND_MAX, CATEGORY_MPH, LANDFALLS, TRACK_NUDGE, entryHeading, exitHeading, trackFor, withNudge, type HurricaneParams, type Landfall } from './hurricane';
import { FAULTS, defaultAftershocks, type Fault, type QuakeParams, type UsgsQuake } from './quake';

export const defaultHurricane = (id: Landfall['id'] = 'tallahassee'): HurricaneParams => {
  const lf = LANDFALLS.find((l) => l.id === id)!;
  return { landfall: id, track: lf.tracks[0].id, heading: lf.heading, bend: 0, category: 3, fwdMph: 12, r34Mi: 150, backupH: 8 };
};

export const fromFault = (f: Fault): QuakeParams => ({
  lat: f.lat,
  lon: f.lon,
  strike: f.strike,
  mag: f.defaultMag,
  depthKm: 10,
  aftershocks: defaultAftershocks(f.defaultMag),
  windowH: 72,
  soil: 1.2,
  backupH: 8,
  label: `${f.name} · ${f.sub}`,
});

export function HurricaneControls({ hp, setHp, onLocate }: { hp: HurricaneParams; setHp: (p: HurricaneParams) => void; onLocate?: () => void }) {
  const lf = LANDFALLS.find((l) => l.id === hp.landfall)!;
  const { track, nudge } = trackFor(lf, hp);
  const set = (patch: Partial<HurricaneParams>) => setHp({ ...hp, ...patch });
  const bend = hp.bend ?? 0;
  return (
    <div>
      <div className="mb-1 text-[10.5px] text-slate-400">Where it hits land first</div>
      <PresetPicker
        value={hp.landfall}
        onChange={(id) => {
          const next = LANDFALLS.find((l) => l.id === id)!;
          setHp({ ...hp, landfall: id, track: next.tracks[0].id, heading: next.heading });
        }}
        cols={5}
        options={LANDFALLS.map((l) => ({ value: l.id, label: l.name, sub: l.sub, title: l.note }))}
      />
      <p className="mt-1.5 text-[10.5px] leading-snug text-slate-400">{lf.note}</p>
      <div className="mb-1 mt-2 flex items-center justify-between gap-2 text-[10.5px] text-slate-400">
        <span>Approach path · the common historical tracks into {lf.name}</span>
        {onLocate && (
          <button onClick={onLocate} className="flex shrink-0 items-center gap-1 rounded-md bg-gold/15 px-1.5 py-0.5 text-[10px] font-semibold text-gold hover:bg-gold/25" title="Zoom the map to the projected storm path">
            <Crosshair size={10} /> Show path
          </button>
        )}
      </div>
      <PresetPicker
        value={track.id}
        onChange={(id) => {
          const t = lf.tracks.find((x) => x.id === id)!;
          set({ track: t.id, heading: t.heading });
        }}
        cols={3}
        options={lf.tracks.map((t) => ({
          value: t.id,
          label: (
            <span className="inline-flex items-center gap-1">
              <ArrowUp size={11} className="shrink-0 text-gold" style={{ transform: `rotate(${t.heading}deg)` }} />
              {compass(t.heading)} <span className="font-normal text-slate-400">{t.heading}°</span>
            </span>
          ),
          sub: t.analog,
          title: `Moving ${t.label.toLowerCase()} (${t.heading}°) at landfall, like ${t.analog}`,
        }))}
      />
      <div className="mt-1.5 grid grid-cols-2 gap-x-3">
        <Slider label="Fine-tune path" value={nudge} min={-TRACK_NUDGE} max={TRACK_NUDGE} step={5} format={(v) => `${v > 0 ? '+' : ''}${v}° · ${compass(withNudge(track, v))}`} onChange={(v) => set({ heading: withNudge(track, v) })} marker={0} hint={`Rotate the ${track.analog} path up to ${TRACK_NUDGE}° either way around the landfall point`} color="#ffd36b" />
        <Slider
          label="Bend (steering winds)"
          value={bend}
          min={-BEND_MAX}
          max={BEND_MAX}
          step={5}
          format={(v) => (v === 0 ? 'Straight' : `${v > 0 ? 'Right' : 'Left'} ${Math.abs(v)}%`)}
          onChange={(v) => set({ bend: v })}
          marker={0}
          hint={`Curve the track: right (clockwise) is the classic recurve as storms meet the westerlies, left bends the other way. Enters moving ${compass(entryHeading(hp))}, exits moving ${compass(exitHeading(hp))}.`}
          color="#ffb648"
        />
        <Slider label="Category at landfall" value={hp.category} min={1} max={5} step={1} format={(v) => `Cat ${v} · ${CATEGORY_MPH[v]}`} unit="mph" onChange={(v) => set({ category: v })} color="#ff4d6a" />
        <Slider label="Forward speed" value={hp.fwdMph} min={4} max={25} step={1} unit="mph" onChange={(v) => set({ fwdMph: v })} hint="Slow storms linger: more hours of damaging wind and rain" color="#9d7bff" />
        <Slider label="Storm size (TS winds)" value={hp.r34Mi} min={80} max={300} step={10} unit="mi" onChange={(v) => set({ r34Mi: v })} hint="Radius of tropical-storm-force (39+ mph) winds" color="#8fe3ff" />
        <Slider label="Cell-site backup power" value={hp.backupH} min={0} max={72} step={2} unit="h" onChange={(v) => set({ backupH: v })} marker={8} hint="Battery/generator hours a site runs after grid power is lost. Tick = typical battery-only site (~8 h)" color="#23e5a0" />
      </div>
    </div>
  );
}

export function QuakeControls({ qp, setQp, faultId, setFaultId, usgs, usgsErr, onReplay }: { qp: QuakeParams; setQp: (p: QuakeParams) => void; faultId: Fault['id'] | null; setFaultId: (id: Fault['id']) => void; usgs: UsgsQuake[] | null; usgsErr: string | null; onReplay: (q: UsgsQuake) => void }) {
  const f = FAULTS.find((x) => x.id === faultId);
  const set = (patch: Partial<QuakeParams>) => setQp({ ...qp, ...patch });
  const biggest = (usgs ?? []).slice().sort((a, b) => b.mag - a.mag).slice(0, 5);
  return (
    <div>
      <div className="mb-1 text-[10.5px] text-slate-400">Fault (or click a real USGS quake on the map)</div>
      <PresetPicker
        value={(faultId ?? '') as Fault['id']}
        onChange={(id) => {
          setFaultId(id);
          setQp(fromFault(FAULTS.find((x) => x.id === id)!));
        }}
        cols={5}
        options={FAULTS.map((x) => ({ value: x.id, label: x.name, sub: x.sub, title: x.note }))}
      />
      <p className="mt-1.5 text-[10.5px] leading-snug text-slate-400">{f ? f.note : `Replaying ${qp.label}.`}</p>
      <div className="mt-1.5 grid grid-cols-2 gap-x-3">
        <Slider label="Magnitude" value={qp.mag} min={4.5} max={8.2} step={0.1} format={(v) => `M${v.toFixed(1)}`} onChange={(v) => set({ mag: Math.round(v * 10) / 10 })} marker={f?.defaultMag} color="#ff4d6a" />
        <Slider label="Depth" value={qp.depthKm} min={4} max={20} step={1} unit="km" onChange={(v) => set({ depthKm: v })} hint="Bay Area quakes are shallow, mostly 5-15 km" color="#9d7bff" />
        <Slider label="Aftershocks (M3.5+)" value={qp.aftershocks} min={0} max={200} step={1} onChange={(v) => set({ aftershocks: v })} marker={defaultAftershocks(qp.mag)} hint="Tick = typical count for this magnitude (Bath's law + Gutenberg-Richter)" color="#ffd36b" />
        <Slider label="Aftershock window" value={qp.windowH} min={6} max={168} step={6} format={(v) => (v >= 48 ? `${Math.round(v / 24)} d` : `${v} h`)} onChange={(v) => set({ windowH: v })} color="#8fe3ff" />
        <Slider label="Soil amplification" value={qp.soil} min={0.8} max={1.8} step={0.05} format={(v) => `×${v.toFixed(2)}`} onChange={(v) => set({ soil: Math.round(v * 100) / 100 })} hint="Soft bay mud and fill amplify shaking; applied region-wide" color="#ffb648" />
        <Slider label="Cell-site backup power" value={qp.backupH} min={0} max={72} step={2} unit="h" onChange={(v) => set({ backupH: v })} marker={8} color="#23e5a0" />
      </div>
      <div className="mt-2">
        <div className="mb-1 flex items-center justify-between">
          <span className="label flex items-center gap-1.5">
            <Radio size={11} /> Real quakes · USGS · last 30 days
          </span>
          <span className="text-[9.5px] text-slate-500">{usgs ? `${usgs.length} in CA, M2.5+` : usgsErr ? 'unavailable' : 'loading…'}</span>
        </div>
        {usgsErr && <div className="rounded-md bg-white/[0.03] px-2 py-1.5 text-[11px] text-slate-500">USGS feed unavailable right now — fault presets still work.</div>}
        <div className="space-y-1">
          {biggest.map((q) => (
            <div key={q.id} className="flex items-center gap-2 rounded-md bg-white/[0.03] px-2 py-1 text-[11px]">
              <span className="mono w-[34px] font-semibold text-violet">M{q.mag.toFixed(1)}</span>
              <span className="min-w-0 flex-1 truncate text-slate-300" title={q.place}>
                {q.place}
                <span className="ml-1 text-slate-500">{new Date(q.time).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
              </span>
              <a href={q.url} target="_blank" rel="noreferrer" className="text-slate-500 hover:text-slate-300" title="USGS event page">
                <ExternalLink size={10} />
              </a>
              <button onClick={() => onReplay(q)} className="rounded bg-violet/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet hover:bg-violet/25">
                Replay
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
