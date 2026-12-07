import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import {
  Rocket,
  Globe2,
  Satellite,
  Radar,
  Plane,
  ShieldAlert,
  Ship,
  CloudLightning,
  Orbit,
  Gauge,
  Snowflake,
  Sparkles,
  Antenna,
  type LucideIcon,
} from 'lucide-react';

export interface TabDef {
  id: string;
  title: string;
  subtitle: string;
  act: string;
  icon: LucideIcon;
  sources: string[];
  wow: string;
  useCase: string;
  component: LazyExoticComponent<ComponentType>;
}

export const ACTS = ['Opening', 'The Network', 'Coverage & Market', 'Markets Served', 'Space Operations', 'Business'];

export const TABS: TabDef[] = [
  {
    id: 'launchpad',
    title: 'Launchpad',
    subtitle: 'The only truly global network — pole to pole, in sync at 27,000 km/h',
    act: 'Opening',
    icon: Sparkles,
    sources: ['celestrak'],
    wow: 'The real constellation assembles itself plane by plane',
    useCase: 'Narrative opener and navigation hub',
    component: lazy(() => import('@/tabs/launchpad/LaunchpadTab')),
  },
  {
    id: 'constellation',
    title: 'Constellation Live',
    subtitle: 'Real-time positions of every StratoSignal NEXT satellite, propagated from public orbital elements',
    act: 'The Network',
    icon: Globe2,
    sources: ['celestrak', 'sim'],
    wow: '66 satellites, 6 polar planes, the counter-rotating seam and a cross-linked mesh in space',
    useCase: 'Network operations situational awareness',
    component: lazy(() => import('@/tabs/constellation/ConstellationTab')),
  },
  {
    id: 'beams',
    title: 'Beam Intelligence',
    subtitle: '3,168 spot beams sweeping the planet. What each one carries, what threatens it, and what to do about it.',
    act: 'The Network',
    icon: Antenna,
    sources: ['celestrak', 'wingbits', 'opencellid', 'financials', 'sim'],
    wow: 'Every 48-beam footprint lit live by load, interference, power, routing or border compliance',
    useCase: 'SNOC fault isolation, capacity planning, spectrum defense, compliance and partner support',
    component: lazy(() => import('@/tabs/beams/BeamsTab')),
  },
  {
    id: 'twin',
    title: 'Satellite Digital Twin',
    subtitle: 'Component-level predictive maintenance for every spacecraft in the fleet',
    act: 'The Network',
    icon: Satellite,
    sources: ['celestrak', 'sim'],
    wow: 'Every part of the spacecraft colored by health — click any component to see its failure forecast',
    useCase: 'Life extension, anomaly detection and spare activation planning',
    component: lazy(() => import('@/tabs/twin/TwinTab')),
  },
  {
    id: 'whitespace',
    title: 'Whitespace',
    subtitle: 'Where terrestrial networks end — and the planet StratoSignal alone still covers',
    act: 'Coverage & Market',
    icon: Radar,
    sources: ['opencellid', 'wingbits', 'sim'],
    wow: 'Five million real cell towers vs. a planet that is mostly dark',
    useCase: 'StratoDirect roaming partner pitch, IoT market sizing and sales targeting',
    component: lazy(() => import('@/tabs/whitespace/WhitespaceTab')),
  },
  {
    id: 'skies',
    title: 'AeroTrace Skies',
    subtitle: 'Global aircraft surveillance — and the oceans terrestrial receivers cannot see',
    act: 'Markets Served',
    icon: Plane,
    sources: ['wingbits', 'sim'],
    wow: 'Thousands of real flight trails animated across the globe',
    useCase: 'Air navigation service providers, airline ops and space-based ADS-B coverage',
    component: lazy(() => import('@/tabs/skies/SkiesTab')),
  },
  {
    id: 'gps',
    title: 'GPS Under Attack',
    subtitle: 'Live GNSS interference measured from aircraft navigation-integrity reports',
    act: 'Markets Served',
    icon: ShieldAlert,
    sources: ['wingbits'],
    wow: 'Real jamming hot spots over the Black Sea, Baltic and Middle East — computed from Marketplace data',
    useCase: 'StratoSignal PNT / PNT ASIC: resilient positioning when GPS is degraded',
    component: lazy(() => import('@/tabs/gps/GpsTab')),
  },
  {
    id: 'hormuz',
    title: 'Strait of Hormuz',
    subtitle: 'Maritime traffic, conflict-driven collapse and AIS position spoofing',
    act: 'Markets Served',
    icon: Ship,
    sources: ['lli'],
    wow: 'Before/after: traffic falls 58% while impossible position jumps explode',
    useCase: 'Maritime safety (GMDSS, SSAS, LRIT), sanctions screening and trusted positioning at sea',
    component: lazy(() => import('@/tabs/hormuz/HormuzTab')),
  },
  {
    id: 'grid',
    title: 'When the Grid Goes Dark',
    subtitle: 'Natural-hazard risk, live disaster events and satellite as the lifeline',
    act: 'Markets Served',
    icon: CloudLightning,
    sources: ['fema', 'ambee', 'opencellid', 'snowml', 'usgs', 'sim'],
    wow: 'Every US county scored for risk with live hazards pulsing on top',
    useCase: 'Emergency services, utilities and continuity-of-operations planning',
    component: lazy(() => import('@/tabs/grid/GridTab')),
  },
  {
    id: 'conjunction',
    title: 'Conjunction Watch',
    subtitle: 'Screening the fleet against real debris from the 2009 StratoSignal 33 / Cosmos 2251 collision',
    act: 'Space Operations',
    icon: Orbit,
    sources: ['celestrak'],
    wow: 'Replay the first-ever satellite collision, then today’s real debris field',
    useCase: 'Collision avoidance, maneuver planning and space sustainability',
    component: lazy(() => import('@/tabs/conjunction/ConjunctionTab')),
  },
  {
    id: 'launch',
    title: 'Launch Control',
    subtitle: 'Mission telemetry from countdown to orbit — replenishing the constellation',
    act: 'Space Operations',
    icon: Rocket,
    sources: ['apogeelaunch', 'snowml', 'openmeteo', 'sim'],
    wow: 'T-minus countdown, liftoff and live telemetry streaming as the vehicle climbs',
    useCase: 'Launch telemetry analytics, anomaly detection and constellation replenishment',
    component: lazy(() => import('@/tabs/launch/LaunchTab')),
  },
  {
    id: 'exec',
    title: 'Executive Command',
    subtitle: 'The business at a glance — fictional demo financials',
    act: 'Business',
    icon: Gauge,
    sources: ['financials'],
    wow: 'Every number animates in and every chart drills down',
    useCase: 'Executive performance, subscriber growth and revenue mix',
    component: lazy(() => import('@/tabs/exec/ExecTab')),
  },
  {
    id: 'sources',
    title: 'Data Cloud',
    subtitle: 'Every dataset behind this app — and what it took to get it',
    act: 'Business',
    icon: Snowflake,
    sources: ['wingbits', 'opencellid', 'lli', 'ambee', 'fema'],
    wow: 'Five Marketplace datasets mounted in minutes, joined with real orbits and demo financials',
    useCase: 'Why Snowflake: zero-copy data sharing and in-place geospatial analytics',
    component: lazy(() => import('@/tabs/sources/SourcesTab')),
  },
];

export const tabById = (id: string) => TABS.find((t) => t.id === id) ?? TABS[0];
