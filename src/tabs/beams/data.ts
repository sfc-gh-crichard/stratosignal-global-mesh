/** Static reference data for Beam Intelligence. Facts are from the "StratoSignal Satellite Beam Visibility Value" brief unless noted; demand hotspots are a simulation input. */

export type ServiceKind = 'voice' | 'sbm' | 'stratus' | 'gmdss' | 'amsrs' | 'dod' | 'ntn' | 'pnt';

export const SERVICE: Record<ServiceKind, { label: string; color: string; safety?: boolean }> = {
  voice: { label: 'Voice', color: '#4cc9ff' },
  sbm: { label: 'SBM / IoT', color: '#23e5a0' },
  stratus: { label: 'Stratus broadband', color: '#9d7bff' },
  gmdss: { label: 'GMDSS (maritime safety)', color: '#ff8a4c', safety: true },
  amsrs: { label: 'AMS(R)S (aviation safety)', color: '#ffd36b', safety: true },
  dod: { label: 'DoD / GMSS', color: '#e07bff' },
  ntn: { label: 'StratoDirect', color: '#23e5c8' },
  pnt: { label: 'PNT / STL', color: '#8fe3ff' },
};

/** Demand hotspots (simulated). sigma in degrees; mix is the service share inside the hotspot. */
export interface Hotspot {
  name: string;
  lat: number;
  lon: number;
  sx: number;
  sy: number;
  w: number;
  mix: Partial<Record<ServiceKind, number>>;
}

const MAR = { voice: 0.25, sbm: 0.2, stratus: 0.3, gmdss: 0.15, pnt: 0.1 };
const AIR = { amsrs: 0.35, stratus: 0.35, voice: 0.15, sbm: 0.15 };
const ENERGY = { voice: 0.3, sbm: 0.35, stratus: 0.25, pnt: 0.1 };
const DOD = { dod: 0.65, voice: 0.15, sbm: 0.1, pnt: 0.1 };
const LAND = { voice: 0.35, sbm: 0.45, stratus: 0.1, pnt: 0.1 };

export const HOTSPOTS: Hotspot[] = [
  { name: 'Strait of Malacca', lat: 2.5, lon: 101.5, sx: 3, sy: 2.5, w: 0.95, mix: MAR },
  { name: 'South China Sea lanes', lat: 12, lon: 113, sx: 6, sy: 6, w: 0.55, mix: MAR },
  { name: 'North Sea energy fields', lat: 56.5, lon: 3, sx: 3.2, sy: 2.6, w: 0.9, mix: ENERGY },
  { name: 'Gulf of Mexico offshore', lat: 26.5, lon: -90.5, sx: 4, sy: 2.5, w: 0.85, mix: ENERGY },
  { name: 'Persian Gulf', lat: 26.8, lon: 52, sx: 3, sy: 2, w: 0.9, mix: { ...MAR, dod: 0.15 } },
  { name: 'Red Sea / Suez', lat: 21, lon: 38.5, sx: 2.2, sy: 6, w: 0.7, mix: MAR },
  { name: 'English Channel', lat: 50.2, lon: -1, sx: 2.5, sy: 1.2, w: 0.6, mix: MAR },
  { name: 'Mediterranean lanes', lat: 36, lon: 16, sx: 9, sy: 2.5, w: 0.45, mix: MAR },
  { name: 'Cape of Good Hope', lat: -35, lon: 20, sx: 4, sy: 2.5, w: 0.4, mix: MAR },
  { name: 'Panama approaches', lat: 8.5, lon: -79.5, sx: 3, sy: 2.5, w: 0.55, mix: MAR },
  { name: 'East China Sea', lat: 30, lon: 125, sx: 4, sy: 3, w: 0.55, mix: MAR },
  { name: 'North Atlantic Tracks', lat: 52, lon: -32, sx: 14, sy: 4, w: 0.62, mix: AIR },
  { name: 'North Pacific routes', lat: 47, lon: -172, sx: 14, sy: 5, w: 0.42, mix: AIR },
  { name: 'Polar air routes', lat: 79, lon: -40, sx: 25, sy: 4, w: 0.28, mix: AIR },
  { name: 'Iraq / Syria operations', lat: 33.5, lon: 42, sx: 3.5, sy: 3, w: 0.95, mix: DOD },
  { name: 'Ukraine & Black Sea', lat: 48, lon: 34, sx: 4, sy: 3, w: 0.98, mix: DOD },
  { name: 'Horn of Africa', lat: 9, lon: 47, sx: 4, sy: 4, w: 0.5, mix: { ...DOD, voice: 0.3 } },
  { name: 'Alaska North Slope', lat: 69.5, lon: -150, sx: 5, sy: 2, w: 0.5, mix: ENERGY },
  { name: 'Alberta oil sands', lat: 57, lon: -112, sx: 3, sy: 2.5, w: 0.5, mix: ENERGY },
  { name: 'Pilbara mining', lat: -22.5, lon: 119, sx: 4, sy: 3, w: 0.55, mix: LAND },
  { name: 'Amazon / Mato Grosso', lat: -12, lon: -56, sx: 7, sy: 5, w: 0.45, mix: LAND },
  { name: 'Kazakh oil & rail', lat: 46.5, lon: 55, sx: 5, sy: 3, w: 0.45, mix: ENERGY },
  { name: 'US West wildland', lat: 41, lon: -116, sx: 6, sy: 5, w: 0.5, mix: { ...LAND, dod: 0.1 } },
  { name: 'Caribbean (hurricane season)', lat: 18, lon: -70, sx: 6, sy: 3, w: 0.5, mix: { voice: 0.45, sbm: 0.2, stratus: 0.2, gmdss: 0.15 } },
  { name: 'Bering Sea fisheries', lat: 57, lon: -172, sx: 5, sy: 3, w: 0.45, mix: MAR },
  { name: 'Svalbard & Barents', lat: 75, lon: 25, sx: 8, sy: 4, w: 0.35, mix: MAR },
  { name: 'Antarctic stations', lat: -77.8, lon: 166.7, sx: 6, sy: 3, w: 0.25, mix: { voice: 0.4, stratus: 0.4, sbm: 0.2 } },
  { name: 'Mongolia herders & mining', lat: 46.5, lon: 104, sx: 6, sy: 3, w: 0.35, mix: LAND },
  { name: 'Sahara & Sahel convoys', lat: 17, lon: 5, sx: 9, sy: 4, w: 0.3, mix: LAND },
];

export const BASE_MIX: Record<'land' | 'sea', Partial<Record<ServiceKind, number>>> = {
  land: { voice: 0.35, sbm: 0.45, stratus: 0.1, pnt: 0.1 },
  sea: { sbm: 0.35, voice: 0.2, stratus: 0.25, gmdss: 0.2 },
};

export interface Site {
  id: string;
  name: string;
  lat: number;
  lon: number;
  kind: string;
  dod?: boolean;
  snoc?: boolean;
}

/** Gateways (teleports) and the SNOC, per the brief. */
export const TELEPORTS: Site[] = [
  { id: 'tempe', name: 'Phoenix, Arizona', lat: 33.4255, lon: -111.94, kind: 'Commercial teleport' },
  { id: 'fairbanks', name: 'Fairbanks, Alaska', lat: 64.8378, lon: -147.7164, kind: 'Teleport / TT&C' },
  { id: 'svalbard', name: 'Svalbard, Norway', lat: 78.2232, lon: 15.6469, kind: 'Teleport / TT&C' },
  { id: 'iqaluit', name: 'Iqaluit, Nunavut', lat: 63.7467, lon: -68.517, kind: 'Teleport / TT&C' },
  { id: 'puntaarenas', name: 'Punta Arenas, Chile', lat: -53.1638, lon: -70.9171, kind: 'Teleport' },
  { id: 'wahiawa', name: 'Wahiawa, Hawaii', lat: 21.5, lon: -158.0, kind: 'DoD gateway', dod: true },
];
export const SNOC: Site[] = [
  { id: 'leesburg', name: 'Leesburg, Virginia', lat: 39.1157, lon: -77.5636, kind: 'Satellite Network Operations Center', snoc: true },
  { id: 'chandler', name: 'Chandler, Arizona', lat: 33.3062, lon: -111.8413, kind: 'Backup SNOC', snoc: true },
];

/** Radio-astronomy observatories that observe the 1612 MHz OH line band (1610.6–1613.8 MHz). */
export const OBSERVATORIES: Site[] = [
  { id: 'gbt', name: 'Green Bank Telescope', lat: 38.433, lon: -79.84, kind: 'USA · NRQZ quiet zone' },
  { id: 'vla', name: 'Very Large Array', lat: 34.079, lon: -107.618, kind: 'USA · New Mexico' },
  { id: 'jodrell', name: 'Jodrell Bank', lat: 53.236, lon: -2.307, kind: 'UK · Lovell Telescope' },
  { id: 'effelsberg', name: 'Effelsberg', lat: 50.525, lon: 6.883, kind: 'Germany · 100 m dish' },
  { id: 'westerbork', name: 'Westerbork', lat: 52.915, lon: 6.604, kind: 'Netherlands · array' },
  { id: 'nancay', name: 'Nançay', lat: 47.38, lon: 2.195, kind: 'France · decimetric' },
  { id: 'gmrt', name: 'GMRT', lat: 19.096, lon: 74.05, kind: 'India · Pune' },
  { id: 'fast', name: 'FAST', lat: 25.653, lon: 106.857, kind: 'China · 500 m dish' },
  { id: 'parkes', name: 'Murriyang (Parkes)', lat: -32.998, lon: 148.263, kind: 'Australia · 64 m dish' },
  { id: 'meerkat', name: 'MeerKAT', lat: -30.713, lon: 21.443, kind: 'South Africa · array' },
];

/** Countries that ban or require permits for satellite phones (per the brief). Names match Natural Earth. */
export const RESTRICTED: { name: string; status: 'banned' | 'permit' }[] = [
  ...['Bangladesh', 'Chad', 'China', 'Cuba', 'India', 'Iran', 'Myanmar', 'Nicaragua', 'North Korea', 'Turkmenistan'].map((name) => ({ name, status: 'banned' as const })),
  ...['Ethiopia', 'Libya', 'Russia', 'Sri Lanka', 'Sudan'].map((name) => ({ name, status: 'permit' as const })),
];

/** Interference zones. BDMSS = BeiDou RDSS uplinks that overlap StratoSignal's band; Ligado = adjacent-band terrestrial risk. */
export const RF_ZONES = [
  { id: 'bdmss', name: 'BDMSS uplink interference', lat: 30, lon: 112, sx: 11, sy: 9, dB: 6.5, color: '#e07bff', note: '6 formal interference reports filed on GMDSS uplinks' },
  { id: 'bdmss-scs', name: 'BDMSS (South China Sea)', lat: 15, lon: 115, sx: 6, sy: 5, dB: 5, color: '#e07bff', note: 'Ship terminals report raised noise floor' },
  { id: 'ligado', name: 'Ligado / AST adjacent band', lat: 38, lon: -96, sx: 14, sy: 7, dB: 2.2, color: '#ffb648', note: 'Adjacent 1626.5+ MHz terrestrial use; $550M AST deal' },
];

export const BEAM_FACTS = {
  beams: 3168,
  activeApprox: 2150,
  blankedApprox: 1018,
  spectrumMHz: 8.725,
  channelKHz: 41.67,
  frameMs: 90,
  reuse: 12,
  footprintKm: 4434,
  groundSpeed: 6.65,
  handoverS: '60–66',
  viewMin: 9,
  viewMaxMin: 11.1,
  minElev: 8.2,
  dopplerKHz: 35.6,
  altKm: 780,
  inclination: 86.4,
  periodMin: 100.3,
  eclipseMaxMin: 35.1,
  thermalCycles: 91766,
  powerKw: 2,
};

/** L-band plan (MHz). */
export const SPECTRUM: { id: string; from: number; to: number; label: string; who: string; color: string; note: string }[] = [
  { id: 'gs', from: 1610.0, to: 1617.775, label: 'Globalstar', who: 'Globalstar', color: '#3d5a80', note: 'Globalstar MSS uplink. Contains the radio-astronomy band.' },
  { id: 'ras', from: 1610.6, to: 1613.8, label: 'RAS 1612 OH', who: 'Radio astronomy', color: '#9d7bff', note: '1612 MHz hydroxyl line. Seventh-order intermod (4f₁ − 3f₂) from loaded StratoSignal carriers can land here.' },
  { id: 'shared', from: 1617.775, to: 1618.725, label: 'Shared', who: 'StratoSignal + Globalstar', color: '#ffb648', note: '0.95 MHz shared slice.' },
  { id: 'iri', from: 1618.725, to: 1626.5, label: 'StratoSignal exclusive', who: 'StratoSignal', color: '#4cc9ff', note: '7.775 MHz exclusive: TDD voice/data, AMS(R)S safety, 1626 MHz paging/PNT. 41.67 kHz channels, 90 ms TDMA frames, 12-cell reuse.' },
  { id: 'ligado', from: 1626.5, to: 1628.5, label: 'Ligado / Inmarsat →', who: 'Ligado, Inmarsat', color: '#5c6f92', note: '1626.5–1645.5 MHz adjacent band. Terrestrial reuse risk; AST $550M spectrum deal.' },
];

/** Partner routes (Q5). */
export interface Route {
  id: string;
  name: string;
  who: string;
  pts: [number, number][]; // [lat, lon]
  mask: number;
  note: string;
}
export const ROUTES: Route[] = [
  { id: 'rtm-sin', name: 'Rotterdam → Singapore', who: 'Container line · Stratus + GMDSS', pts: [[51.9, 4.1], [49.9, -2], [43.5, -9.6], [36, -6], [37.2, 10], [33, 26], [31.3, 32.3], [20, 38.6], [12.5, 44], [10, 60], [6, 80], [5.8, 95], [1.3, 103.8]], mask: 8.2, note: 'Open sea: the 8.2° mask is the right model.' },
  { id: 'ala-uru', name: 'Almaty → Urumqi', who: 'Freight tracker · SBM', pts: [[43.24, 76.9], [43.9, 78.6], [44.2, 80.4], [44.17, 80.9], [44.0, 83.5], [43.8, 87.6]], mask: 10, note: 'The tracker crosses into China, where satellite terminals are banned. Coverage is fine; the network refuses registration.' },
  { id: 'chi-hkg', name: 'Chicago → Hong Kong (polar)', who: 'Airline · AMS(R)S + Stratus', pts: [[41.98, -87.9], [52, -95], [62, -100], [72, -100], [82, -90], [86, 0], [80, 100], [68, 115], [55, 118], [42, 116], [30, 115], [22.3, 113.9]], mask: 8.2, note: 'Over the pole every plane converges: the densest coverage on Earth.' },
  { id: 'gcy', name: 'Grand Canyon field team', who: 'Search & rescue · voice + SBM', pts: [[36.06, -112.14], [36.1, -112.09], [36.2, -112.0], [36.25, -111.95]], mask: 40, note: 'Canyon walls block most of the sky. Raise the mask to see why calls drop.' },
];

export const FIN = {
  revenue: 540.5,
  margin: 56.8,
  oebitda: 307.1,
  subs: 1.7,
  npv: 958,
  q4: [
    { seg: 'Voice & Data', v: 37.0, yoy: 4 },
    { seg: 'IoT', v: 28.6, yoy: 11 },
    { seg: 'GMSS', v: 17.1, yoy: 3 },
    { seg: 'Hosted payload', v: 8.3, yoy: -13 },
    { seg: 'Broadband', v: 7.6, yoy: -9 },
  ],
  dep: { short: 240.0, long: 171.4 },
};
