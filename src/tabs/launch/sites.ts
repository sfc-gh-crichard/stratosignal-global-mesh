// Launch sites for the Launch Control scenario. `idx` is the SITE_IDX feature of STRATOSIGNAL_MESH.ML.LAUNCH_SCRUB_RISK
// (scripts/ml/02_training_data.sql), and `clim` matches the climatology the training data was drawn from.
export interface Weather {
  tempF: number;
  humidity: number;
  windMph: number;
  gustMph: number;
  upperKt: number;
  precipPct: number;
  cloudLowPct: number;
}

export interface Site {
  id: 'mahia' | 'wallops' | 'vandenberg' | 'cape' | 'kourou';
  idx: number;
  name: string;
  short: string;
  where: string;
  lat: number;
  lon: number;
  /** Launch azimuth, degrees clockwise from north. */
  az: number;
  target: string;
  /** Ember-class vehicles don't fly from here today. */
  whatIf: boolean;
  note: string;
  clim: Weather;
}

export const SITES: Site[] = [
  {
    id: 'mahia',
    idx: 0,
    name: 'LC-1 Māhia',
    short: 'Māhia',
    where: 'Māhia Peninsula, New Zealand',
    lat: -39.262,
    lon: 177.865,
    az: 190,
    target: 'Sun-synchronous LEO',
    whatIf: false,
    note: "Apogee Launch's primary Ember pad; flies south over open ocean for sun-synchronous orbits.",
    clim: { tempF: 58, humidity: 76, windMph: 14, gustMph: 21, upperKt: 70, precipPct: 30, cloudLowPct: 45 },
  },
  {
    id: 'wallops',
    idx: 1,
    name: 'LC-2 Wallops',
    short: 'Wallops',
    where: 'Wallops Island, Virginia',
    lat: 37.833,
    lon: -75.488,
    az: 110,
    target: 'Mid-inclination LEO',
    whatIf: false,
    note: "Apogee Launch's US Ember pad at NASA Wallops; the winter jet stream overhead makes upper-level winds the usual constraint.",
    clim: { tempF: 58, humidity: 68, windMph: 12, gustMph: 19, upperKt: 95, precipPct: 28, cloudLowPct: 40 },
  },
  {
    id: 'vandenberg',
    idx: 2,
    name: 'SLC-4E Vandenberg',
    short: 'Vandenberg',
    where: 'Vandenberg SFB, California',
    lat: 34.632,
    lon: -120.611,
    az: 188,
    target: 'Polar LEO (86.4°, StratoSignal NEXT plane)',
    whatIf: true,
    note: 'All eight StratoSignal NEXT deployment launches (2017–2019) flew from Vandenberg on Falcon 9. Coastal marine layer brings low cloud.',
    clim: { tempF: 62, humidity: 76, windMph: 11, gustMph: 18, upperKt: 60, precipPct: 12, cloudLowPct: 58 },
  },
  {
    id: 'cape',
    idx: 3,
    name: 'SLC-40 Cape Canaveral',
    short: 'Cape',
    where: 'Cape Canaveral SFS, Florida',
    lat: 28.562,
    lon: -80.577,
    az: 90,
    target: 'Low-inclination LEO',
    whatIf: true,
    note: 'Busiest US range; afternoon thunderstorms and lightning rules drive most weather scrubs.',
    clim: { tempF: 77, humidity: 77, windMph: 12, gustMph: 19, upperKt: 55, precipPct: 38, cloudLowPct: 40 },
  },
  {
    id: 'kourou',
    idx: 4,
    name: 'ELA Kourou',
    short: 'Kourou',
    where: 'Guiana Space Centre, French Guiana',
    lat: 5.239,
    lon: -52.768,
    az: 90,
    target: 'Equatorial / LEO',
    whatIf: true,
    note: 'Five degrees from the equator; warm, humid and showery, with light upper-level winds.',
    clim: { tempF: 84, humidity: 84, windMph: 9, gustMph: 15, upperKt: 35, precipPct: 48, cloudLowPct: 50 },
  },
];

export const siteById = (id: string) => SITES.find((s) => s.id === id) ?? SITES[0];

/** Model row for LAUNCH_SCRUB_RISK, clamped to the trained/allowlisted ranges (server/mlApi.mjs). */
export function launchRow(site: Site, w: Weather) {
  const c = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return {
    SITE_IDX: site.idx,
    TEMP_F: c(w.tempF, -20, 120),
    HUMIDITY_PCT: c(w.humidity, 0, 100),
    WIND_MPH: c(w.windMph, 0, 80),
    GUST_MPH: c(Math.max(w.gustMph, w.windMph), 0, 110),
    UPPER_WIND_KT: c(w.upperKt, 0, 250),
    PRECIP_PCT: c(w.precipPct, 0, 100),
    CLOUD_LOW_PCT: c(w.cloudLowPct, 0, 100),
  };
}

export const LAUNCH_LABELS: Record<string, string> = {
  SITE_IDX: 'Launch site',
  TEMP_F: 'Temperature',
  HUMIDITY_PCT: 'Humidity',
  WIND_MPH: 'Ground wind',
  GUST_MPH: 'Gusts',
  UPPER_WIND_KT: 'Upper-level wind',
  PRECIP_PCT: 'Rain / lightning',
  CLOUD_LOW_PCT: 'Low cloud',
};

/** Hold call-outs worded like a launch director, keyed by the feature driving the scrub risk. */
export const HOLD_REASON: Record<string, string> = {
  SITE_IDX: 'Range weather constraint',
  TEMP_F: 'Temperature outside vehicle limits',
  HUMIDITY_PCT: 'Saturated air — icing risk on the vehicle',
  WIND_MPH: 'Ground winds above the pad limit',
  GUST_MPH: 'Peak gusts above the pad limit',
  UPPER_WIND_KT: 'Upper-level wind shear — high loads at Max-Q',
  PRECIP_PCT: 'Precipitation / lightning within range',
  CLOUD_LOW_PCT: 'Thick cloud layer — triggered-lightning rule',
};
