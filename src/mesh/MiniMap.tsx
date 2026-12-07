import { useMemo, useState } from 'react';
import * as h3 from 'h3-js';
import { ScatterplotLayer } from '@deck.gl/layers';
import { DeckMap, type ViewState } from '@/engines/map/DeckMap';
import { showTip, hideTip, TipBody } from '@/ui/HoverTip';
import { geoColumns, LAT, LON } from './geoColumns';

type Row = Record<string, unknown>;
interface Pt {
  lat: number;
  lon: number;
  v: number;
  row: Row;
}

function toPoints(rows: Row[], columns: string[]): { pts: Pt[]; measure?: string; label?: string } {
  const g = geoColumns(columns);
  if (!g) return { pts: [] };
  const numeric = columns.filter((c) => !LAT.test(c) && !LON.test(c) && rows.some((r) => typeof r[c] === 'number'));
  const measure = numeric[numeric.length - 1];
  const label = columns.find((c) => !numeric.includes(c) && c !== g.lat && c !== g.lon && c !== g.cell);
  const pts: Pt[] = [];
  for (const row of rows) {
    let lat: number | null = null;
    let lon: number | null = null;
    if ('lat' in g && g.lat && g.lon) {
      lat = Number(row[g.lat]);
      lon = Number(row[g.lon]);
    } else if (g.cell && typeof row[g.cell] === 'string' && h3.isValidCell(row[g.cell] as string)) {
      [lat, lon] = h3.cellToLatLng(row[g.cell] as string);
    }
    if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    pts.push({ lat, lon, v: measure ? Number(row[measure]) || 0 : 1, row });
  }
  return { pts, measure, label };
}

/** Compact globe that plots an agent result (e.g. "map it") in the Global Mesh basemap style. Lazy-loaded by MessageView. */
export default function MiniMap({ rows, columns, height = 260 }: { rows: Row[]; columns: string[]; height?: number }) {
  const { pts, measure, label } = useMemo(() => toPoints(rows, columns), [rows, columns]);
  const max = Math.max(1, ...pts.map((p) => p.v));
  const center = useMemo<ViewState>(() => {
    if (!pts.length) return { longitude: 20, latitude: 20, zoom: 0.6 };
    const lon = pts.reduce((s, p) => s + p.lon, 0) / pts.length;
    const lat = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
    return { longitude: lon, latitude: Math.max(-60, Math.min(60, lat)), zoom: 0.55 };
  }, [pts]);
  const [vs, setVs] = useState<ViewState>(center);
  const layers = useMemo(
    () => [
      new ScatterplotLayer<Pt>({
        id: 'mesh-points',
        data: pts,
        getPosition: (d) => [d.lon, d.lat],
        getRadius: (d) => 60_000 + 340_000 * Math.sqrt(d.v / max),
        radiusUnits: 'meters',
        getFillColor: [76, 201, 255, 170],
        getLineColor: [196, 240, 255, 230],
        lineWidthMinPixels: 1,
        stroked: true,
        pickable: true,
        onHover: (info) => {
          const p = info.object as Pt | undefined;
          if (!p) return hideTip();
          showTip(
            <TipBody
              title={label ? String(p.row[label] ?? '') || 'Location' : 'Location'}
              rows={[
                ...(measure ? ([[measure.replace(/_/g, ' ').toLowerCase(), Number(p.row[measure]).toLocaleString()]] as [string, string][]) : []),
                ['lat / lon', `${p.lat.toFixed(2)}, ${p.lon.toFixed(2)}`],
              ]}
            />,
          );
        },
      }),
    ],
    [pts, max, measure, label],
  );
  if (!pts.length) return null;
  return (
    <div className="relative overflow-hidden rounded-lg border border-white/10" style={{ height }} onPointerLeave={() => hideTip()}>
      <DeckMap layers={layers} mode="globe" viewState={vs} onViewState={setVs} />
      <div className="pointer-events-none absolute bottom-1.5 left-2 text-[10px] text-slate-400">
        {pts.length} locations{measure ? ` · sized by ${measure.replace(/_/g, ' ').toLowerCase()}` : ''} · drag to rotate
      </div>
    </div>
  );
}
