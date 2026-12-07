export type SourceKind = 'marketplace' | 'real' | 'public' | 'simulated';

export interface DataSource {
  id: string;
  kind: SourceKind;
  name: string;
  provider: string;
  short: string;
  listing?: { title: string; globalName: string; url: string; database: string; objects: string[] };
  rows?: string;
  snapshot?: string;
  howUsed: string;
  license?: string;
}

const mkt = (globalName: string) => `https://app.snowflake.com/marketplace/listing/${globalName}`;

export const SOURCES: Record<string, DataSource> = {
  wingbits: {
    id: 'wingbits',
    kind: 'marketplace',
    name: 'Global ADS-B aircraft position data',
    provider: 'Wingbits',
    short: 'Wingbits ADS-B',
    listing: {
      title: 'Global ADS-B aircraft position data',
      globalName: 'GZTIZ8TXQQ',
      url: mkt('GZTIZ8TXQQ'),
      database: 'MKT_WINGBITS_ADSB',
      objects: ['PUBLIC.AIRCRAFTPOSITIONDATA'],
    },
    rows: '3,288,301 position reports · 14,990 aircraft',
    snapshot: '2025-08-12 12:00–12:20 UTC',
    howUsed: 'Aircraft trails, terrestrial coverage gaps, and GPS integrity (NACp/NIC) per H3 cell computed in Snowflake with H3_LATLNG_TO_CELL_STRING.',
  },
  opencellid: {
    id: 'opencellid',
    kind: 'marketplace',
    name: 'OpenCelliD — Open Database of Cell Towers',
    provider: 'dataconsulting.pl (OpenCelliD.org)',
    short: 'OpenCelliD towers',
    listing: {
      title: 'OpenCelliD - Open Database of Cell Towers',
      globalName: 'GZSVZ8ON6J',
      url: mkt('GZSVZ8ON6J'),
      database: 'MKT_OPENCELLID',
      objects: ['PUBLIC.RAW_CELL_TOWERS'],
    },
    rows: '5,256,962 cell towers · 190 countries',
    snapshot: 'Towers observed in the last 18 months (weekly refresh)',
    howUsed: 'Terrestrial coverage footprint by radio technology, aggregated to H3 cells in Snowflake to find whitespace.',
    license: 'CC BY-SA 4.0 — OpenCelliD Project',
  },
  lli: {
    id: 'lli',
    kind: 'marketplace',
    name: 'Insights into Strait of Hormuz and US-Iran Conflict',
    provider: "Lloyd's List Intelligence",
    short: "Lloyd's List AIS",
    listing: {
      title: 'Insights into Strait of Hormuz and US-Iran Conflict',
      globalName: 'GZSVZEN2ML',
      url: mkt('GZSVZEN2ML'),
      database: 'MKT_LLI_HORMUZ',
      objects: ['SEAORBIS_HORMUZ_20260210_SAMPLE_DATA_SV', 'SEAORBIS_HORMUZ_20260315_SAMPLE_DATA_SV', 'SEAORBIS_HORMUZ_VESSEL_OVERVIEW_SAMPLE_DATA_SV'],
    },
    rows: '1,588,994 AIS messages · 9,917 vessel-tracks',
    snapshot: '2026-02-10 05:00–06:00 UTC vs 2026-03-15 05:00–06:00 UTC',
    howUsed: 'Vessel tracks, traffic collapse before/after, and position-jump (spoofing-like) detection.',
  },
  ambee: {
    id: 'ambee',
    kind: 'marketplace',
    name: 'Global Natural Disasters Data — Historical and Present Conditions',
    provider: 'Ambee',
    short: 'Ambee disasters',
    listing: {
      title: 'Ambee Global Natural Disasters Data - Historical and Present Conditions',
      globalName: 'GZTYZEQB2F0',
      url: mkt('GZTYZEQB2F0'),
      database: 'MKT_AMBEE_DISASTERS',
      objects: ['ND.ND_ACTUALS'],
    },
    rows: '871 events (limited trial)',
    snapshot: 'Events Nov 2025 – Nov 2026',
    howUsed: 'Live hazard events (floods, storms, earthquakes, cyclones) overlaid on terrestrial risk.',
  },
  fema: {
    id: 'fema',
    kind: 'marketplace',
    name: 'FEMA National Risk Index',
    provider: 'kipi.ai',
    short: 'FEMA Risk Index',
    listing: {
      title: 'FEMA National Risk Index',
      globalName: 'GZSTZKU9FH9',
      url: mkt('GZSTZKU9FH9'),
      database: 'MKT_FEMA_NRI',
      objects: ['NRI_SCH.NRI_COUNTIES'],
    },
    rows: '3,231 US counties · 18 hazards',
    snapshot: 'FEMA NRI current release',
    howUsed: 'County risk score, expected annual loss, social vulnerability, and community resilience.',
  },
  celestrak: {
    id: 'celestrak',
    kind: 'real',
    name: 'CelesTrak GP orbital elements (OMM JSON)',
    provider: 'CelesTrak / 18th SDS',
    short: 'Real orbits · CelesTrak',
    rows: '80 StratoSignal NEXT · 640 debris fragments in band',
    snapshot: 'Elements epoch 2026-11-04 (fetched 2026-11-05)',
    howUsed: 'Real satellite positions propagated live in the browser with SGP4 (satellite.js).',
  },
  financials: {
    id: 'financials',
    kind: 'simulated',
    name: 'StratoSignal demo financials (fictional)',
    provider: 'Synthetic quarterly results for the fictional company StratoSignal',
    short: 'Demo financials',
    snapshot: 'Q1 2024 - Q3 2026 (fictional)',
    howUsed: 'Revenue, subscribers, ARPU and OEBITDA. Fictional figures for demonstration only.',
  },
  apogeelaunch: {
    id: 'apogeelaunch',
    kind: 'public',
    name: 'Apogee Launch public launch record',
    provider: 'Apogee Launch releases / public launch record',
    short: 'Public launch record',
    snapshot: 'Through Ember flight 99 (Nov 3, 2026)',
    howUsed: 'Launch counts by year, success record, vehicle specs.',
  },
  snowml: {
    id: 'snowml',
    kind: 'real',
    name: 'Snowflake ML — scenario models (Model Registry)',
    provider: 'Trained in Snowflake: STRATOSIGNAL_MESH.ML.TRAIN_SCENARIO_MODELS()',
    short: 'Snowflake ML',
    rows: '4 XGBoost models · 60,000 training rows each',
    snapshot: 'V1, trained 2026-12-01',
    howUsed:
      'LAUNCH_SCRUB_RISK, HURRICANE_TOWER_OUTAGE, HURRICANE_RESTORE_HOURS and QUAKE_TOWER_OUTAGE. Features are real Marketplace data (FEMA NRI, OpenCelliD) and live weather; the training outcomes are simulated from documented rules. Scored in the browser from the exported trees; "Verify in Snowflake" runs MODEL(...)!PREDICT_PROBA live.',
  },
  openmeteo: {
    id: 'openmeteo',
    kind: 'public',
    name: 'Open-Meteo weather forecast API',
    provider: 'Open-Meteo.com (CC BY 4.0)',
    short: 'Open-Meteo forecast',
    snapshot: 'Live 7-day forecast, fetched in the browser',
    howUsed: 'Daily temperature, humidity, wind, gusts, precipitation, low cloud and 250 hPa (jet-level) wind for each launch site or landfall city.',
    license: 'CC BY 4.0 — Open-Meteo',
  },
  usgs: {
    id: 'usgs',
    kind: 'public',
    name: 'USGS earthquake catalog (FDSN event service)',
    provider: 'U.S. Geological Survey',
    short: 'USGS quakes',
    snapshot: 'Live: last 30 days, M2.5+, fetched in the browser',
    howUsed: 'Real recent California earthquakes on the map; any one can be replayed as the scenario (location, magnitude, depth).',
  },
  sim: {
    id: 'sim',
    kind: 'simulated',
    name: 'Simulated operational data',
    provider: 'Seeded generator (deterministic)',
    short: 'Simulated',
    howUsed: 'Telemetry, health, beam load and demand values are synthetic but anchored to public parameters.',
  },
};

export const MARKETPLACE_IDS = ['wingbits', 'opencellid', 'lli', 'ambee', 'fema'] as const;
