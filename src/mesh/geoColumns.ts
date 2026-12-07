// Kept apart from MiniMap.tsx so chat messages can detect plottable results without loading deck.gl and h3-js.
export const LAT = /(^|_)(lat|latitude)$/i;
export const LON = /(^|_)(lon|lng|long|longitude)$/i;
export const H3 = /(^|_)h3(_cell)?$|h3_cell$/i;

/** Finds plottable geography in a result: lat/lon columns, or an H3 cell column. */
export function geoColumns(columns: string[]) {
  const lat = columns.find((c) => LAT.test(c));
  const lon = columns.find((c) => LON.test(c));
  const cell = columns.find((c) => H3.test(c));
  if (lat && lon) return { lat, lon };
  if (cell) return { cell };
  return null;
}
