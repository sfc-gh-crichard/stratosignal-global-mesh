import { useEffect, useState } from 'react';
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Sun, WifiOff, type LucideIcon } from 'lucide-react';
import clsx from 'clsx';

export interface WeatherDay {
  date: string; // YYYY-MM-DD local to the place
  label: string; // Mon, Tue...
  tempF: number; // daily max
  tempMinF: number;
  humidity: number; // mean %
  windMph: number; // max sustained 10 m
  gustMph: number;
  precipPct: number; // max probability
  cloudLowPct: number; // daytime mean low cloud
  upperKt: number; // max 250 hPa wind (jet level), knots
  code: number; // WMO weather code
}

const cache = new Map<string, Promise<WeatherDay[]>>();

/** 7-day forecast from Open-Meteo (free, no key, CORS-enabled), aggregated to the fields the scenario models use. */
export function loadForecast(lat: number, lon: number): Promise<WeatherDay[]> {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  if (!cache.has(key)) {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&timezone=auto&forecast_days=7` +
      '&temperature_unit=fahrenheit&wind_speed_unit=mph' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,wind_speed_10m_max,wind_gusts_10m_max,precipitation_probability_max' +
      '&hourly=cloud_cover_low,wind_speed_250hPa';
    const p = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
        return r.json();
      })
      .then((j) => {
        const d = j.daily;
        const h = j.hourly;
        return (d.time as string[]).map((date, i) => {
          const hrs = (h.time as string[]).map((t, k) => [t, k] as const).filter(([t]) => t.startsWith(date));
          const day = hrs.filter(([t]) => {
            const hh = Number(t.slice(11, 13));
            return hh >= 9 && hh <= 18;
          });
          const lowCloud = day.length ? day.reduce((s, [, k]) => s + (h.cloud_cover_low[k] ?? 0), 0) / day.length : 0;
          const jet = Math.max(0, ...hrs.map(([, k]) => h.wind_speed_250hPa[k] ?? 0)) * 0.868976;
          return {
            date,
            label: new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' }),
            tempF: d.temperature_2m_max[i],
            tempMinF: d.temperature_2m_min[i],
            humidity: d.relative_humidity_2m_mean[i],
            windMph: d.wind_speed_10m_max[i],
            gustMph: d.wind_gusts_10m_max[i],
            precipPct: d.precipitation_probability_max[i] ?? 0,
            cloudLowPct: Math.round(lowCloud),
            upperKt: Math.round(jet),
            code: d.weather_code[i],
          } satisfies WeatherDay;
        });
      });
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return cache.get(key)!;
}

function icon(code: number): LucideIcon {
  if (code >= 95) return CloudLightning;
  if (code >= 71 && code <= 86) return CloudSnow;
  if (code >= 61) return CloudRain;
  if (code >= 51) return CloudDrizzle;
  if (code >= 45) return CloudFog;
  if (code >= 3) return Cloud;
  if (code >= 1) return CloudSun;
  return Sun;
}

/** Clickable 7-day strip. Picking a day hands its values to the scenario sliders. */
export function WeatherBox({
  lat,
  lon,
  place,
  selected,
  onPick,
  onLoad,
}: {
  lat: number;
  lon: number;
  place: string;
  selected: string | null;
  onPick: (d: WeatherDay) => void;
  onLoad?: (days: WeatherDay[]) => void;
}) {
  const [days, setDays] = useState<WeatherDay[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setDays(null);
    setErr(null);
    loadForecast(lat, lon)
      .then((d) => {
        if (!alive) return;
        setDays(d);
        onLoad?.(d);
      })
      .catch((e) => alive && setErr(String(e.message ?? e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lat, lon]);

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="label">7-day forecast · {place}</span>
        <span className="text-[9.5px] text-slate-500">Open-Meteo · live</span>
      </div>
      {err ? (
        <div className="flex items-center gap-1.5 rounded-md bg-white/[0.03] px-2 py-2 text-[11px] text-slate-400">
          <WifiOff size={12} /> Forecast unavailable — using typical weather for this site.
        </div>
      ) : (
        <div className="grid grid-cols-7 gap-1">
          {(days ?? Array.from({ length: 7 }, () => null)).map((d, i) => {
            const Icon = d ? icon(d.code) : Cloud;
            const on = d && selected === d.date;
            return (
              <button
                key={d?.date ?? i}
                disabled={!d}
                onClick={() => d && onPick(d)}
                title={d ? `${d.date}: ${Math.round(d.tempF)}°F, wind ${Math.round(d.windMph)} mph (gusts ${Math.round(d.gustMph)}), rain ${d.precipPct}%, low cloud ${d.cloudLowPct}%, jet ${d.upperKt} kt` : 'Loading'}
                className={clsx('flex flex-col items-center rounded-md py-1 transition', on ? 'bg-iri-500/25 shadow-[inset_0_0_0_1px_rgba(76,201,255,0.5)]' : 'bg-white/[0.04] hover:bg-white/[0.09]', !d && 'animate-pulse')}
              >
                <span className="text-[9.5px] font-semibold text-slate-400">{d ? (i === 0 ? 'Today' : d.label) : '···'}</span>
                <Icon size={14} className={clsx('my-0.5', d && d.precipPct >= 50 ? 'text-iri-300' : 'text-gold')} />
                <span className="mono text-[11px] font-semibold text-white">{d ? `${Math.round(d.tempF)}°` : ''}</span>
                <span className="mono text-[9px] text-slate-400">{d ? `${Math.round(d.windMph)}mph` : ''}</span>
                <span className="mono text-[9px] text-iri-300/80">{d ? `${d.precipPct}%` : ''}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
