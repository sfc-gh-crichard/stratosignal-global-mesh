import { useApp } from '@/app/store';
import { tabById } from '@/app/tabs';
import { SOURCES } from '@/data/sources';
import type { Dashboard, DashboardCard } from './types';

/** Starter questions per Global Mesh tab (StratoSignal-first; each maps to data Ask Mesh can actually query). */
export const STARTERS: Record<string, string[]> = {
  launchpad: ["Give me a one-minute brief on StratoSignal's Q3 2026 results", 'Where is GPS jamming worst right now?', 'What share of the planet has no terrestrial cell coverage?'],
  constellation: ['How many billable subscribers does StratoSignal have by segment?', 'What network operations incidents were logged this year?', 'Which customers renew in the next 12 months?'],
  beams: ['What network operations incidents were logged this year, and which were RF or interference related?', 'How fast are commercial IoT subscribers and revenue growing?', 'Which GNSS interference incidents affected our customers?'],
  twin: ['What hurricane continuity exercises were run?', 'Show network operations incidents', 'How is the OEBITDA margin trending by quarter?'],
  whitespace: ['Top 10 countries with high air traffic and no terrestrial coverage. Map it.', 'What share of land has no cell towers on record?', 'How fast are commercial IoT subscribers growing?'],
  skies: ["What's driving hosted payload & other revenue, and is it durable?", 'Summarize our AeroTrace data-service agreements', 'How much aviation traffic passed through GNSS interference hotspots?'],
  gps: ["GPS jamming is up in the Baltic. How much aviation and maritime traffic is that, and what's the PNT revenue opportunity?", 'Map the high GPS interference cells', 'Which aviation customers had degraded GPS in the Baltic?'],
  hormuz: ['Why did traffic drop 58%, and which of our customers were affected?', 'Show Hormuz traffic by vessel type for both snapshots', 'Draft a note to the maritime partner team with these findings'],
  grid: ['Which US counties have the highest FEMA risk scores?', 'Summarize the hurricane-season continuity after-action reports', 'How many hazard events are there by type?'],
  conjunction: ['What crosslink or gateway incidents were logged?', 'Show network operations incidents', 'How has total revenue trended by quarter?'],
  launch: ['Which partners serve the most customers?', 'How has OEBITDA trended by quarter?', 'Project total billable subscribers through 2027'],
  exec: ["What's driving the hosted payload +121%, and is it durable?", 'Show ARPU by segment over time', 'Project commercial IoT subscribers through 2027 if jamming events keep rising'],
  sources: ['How did vessel traffic and spoofing in the Strait of Hormuz change?', 'How many cell towers are in the OpenCelliD data, and how many are 5G?', 'What share of aircraft reported degraded GPS by region?'],
};

export const STUDIO_STARTERS = ['Summarize what this dashboard shows in three bullets', 'Which chart here is the biggest risk, and why?', 'What changed most since last year across these charts?'];

const KIND: Record<string, string> = { marketplace: 'Marketplace', real: 'Public orbital data', public: 'Reported', simulated: 'Simulated' };

/** Short context preamble describing what the user is looking at. Sent with each message, never shown in the transcript. */
export function pageContext(selection: string | null) {
  const tab = tabById(useApp.getState().tab);
  const srcs = tab.sources
    .map((s) => SOURCES[s])
    .filter(Boolean)
    .map((s) => `${s.short} (${KIND[s.kind] ?? s.kind})`)
    .join(', ');
  const sel = selection ? ` Selected item on screen: "${selection.slice(0, 160)}".` : '';
  return {
    label: tab.title,
    text: `[Page context: the user is viewing the Global Mesh tab "${tab.title}" (${tab.subtitle}). Data on this screen: ${srcs || 'n/a'}.${sel}]`,
  };
}

const rowsSample = (c: DashboardCard, n: number) => {
  const values = c.spec?.data?.values;
  return Array.isArray(values) ? values.slice(0, n) : [];
};

export function cardContext(c: DashboardCard, rows = 60) {
  return `Chart "${c.title}"${c.note ? ` (note: ${c.note})` : ''}. Built from the question: "${c.question}". Data classes: ${c.dataClasses.join(', ') || 'unknown'}.${c.sql ? ` SQL: ${c.sql.slice(0, 1500)}` : ''} Data (${rowsSample(c, 10_000).length} rows; first ${rows}): ${JSON.stringify(rowsSample(c, rows))}`;
}

/** Context for questions asked inside Dashboard Studio: every card's title, question and a data sample (bounded). */
export function dashboardContext(d: Dashboard, focus?: DashboardCard) {
  if (focus) return `[Dashboard context: the user is asking about one chart on their dashboard "${d.name}". ${cardContext(focus, 80)}]`;
  let out = `[Dashboard context: dashboard "${d.name}" with ${d.cards.length} chart(s). `;
  for (const c of d.cards) {
    const next = `${cardContext(c, 25)} `;
    if (out.length + next.length > 24_000) {
      out += `(${d.cards.length - d.cards.indexOf(c)} more charts omitted for length.) `;
      break;
    }
    out += next;
  }
  return `${out.trim()}]`;
}
