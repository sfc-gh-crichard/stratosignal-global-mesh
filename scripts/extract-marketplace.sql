-- Snowflake Marketplace extracts used by the StratoSignal Viz app.
-- Run in your own account (listings below were mounted in AWS_US_WEST_2).
-- Listings mounted on 2026-11-05 (free, instant access):
--   MKT_WINGBITS_ADSB   <- GZTIZ8TXQQ   Wingbits: Global ADS-B aircraft position data
--   MKT_OPENCELLID      <- GZSVZ8ON6J   dataconsulting.pl: OpenCelliD - Open Database of Cell Towers (CC BY-SA 4.0)
--   MKT_LLI_HORMUZ      <- GZSVZEN2ML   Lloyd's List Intelligence: Insights into Strait of Hormuz and US-Iran Conflict
--   MKT_AMBEE_DISASTERS <- GZTYZEQB2F0  Ambee: Global Natural Disasters Data (limited trial)
--   MKT_FEMA_NRI        <- GZSTZKU9FH9  kipi.ai: FEMA National Risk Index
-- Each result set is saved as JSON into scripts/raw/mkt-*.json, then `node scripts/build-data.mjs`.

-- mkt-wingbits-gps-hex.json : GPSJam-style navigation integrity per H3 res-3 cell
WITH per_ac AS (
  SELECT H3_LATLNG_TO_CELL_STRING(LA, LO, 3) AS hex, H,
         AVG(NP) AS avg_nacp, MIN(N) AS min_nic, COUNT(*) AS msgs, AVG(AB) AS alt
  FROM MKT_WINGBITS_ADSB.PUBLIC.AIRCRAFTPOSITIONDATA
  WHERE LA BETWEEN -90 AND 90 AND LO BETWEEN -180 AND 180 AND NP IS NOT NULL
  GROUP BY 1, 2)
SELECT hex, COUNT(*) AS aircraft, COUNT_IF(avg_nacp < 8) AS bad,
       ROUND(AVG(avg_nacp), 2) AS mean_nacp, ROUND(AVG(min_nic), 2) AS mean_nic, SUM(msgs) AS msgs
FROM per_ac GROUP BY hex ORDER BY hex;

-- mkt-wingbits-flights.json : 4,500 flight trails, one point per minute (degraded-NACp aircraft first)
WITH b AS (
  SELECT H, F, C, LA, LO, AB, GS, NP,
         DATEDIFF('second', '2025-08-12 12:00:00'::TIMESTAMP_NTZ, TRY_TO_TIMESTAMP_NTZ(REPLACE(TIMESTAMP,'Z',''))) AS s
  FROM MKT_WINGBITS_ADSB.PUBLIC.AIRCRAFTPOSITIONDATA
  WHERE LA BETWEEN -90 AND 90 AND LO BETWEEN -180 AND 180),
one AS (SELECT * FROM b WHERE s IS NOT NULL QUALIFY ROW_NUMBER() OVER (PARTITION BY H, FLOOR(s/60) ORDER BY s) = 1),
ac AS (SELECT H, ANY_VALUE(F) f, ANY_VALUE(C) c, COUNT(*) npts, AVG(NP) nacp, AVG(GS) gs, MAX(AB) maxalt FROM one GROUP BY H HAVING npts >= 8 AND MAX(AB) > 5000),
sel AS (SELECT * FROM ac QUALIFY ROW_NUMBER() OVER (ORDER BY IFF(nacp < 8, 0, 1), HASH(H)) <= 4500)
SELECT sel.H AS hex, TRIM(sel.f) AS cs, sel.c AS cat, ROUND(sel.nacp,1) AS nacp, ROUND(sel.gs) AS gs, ROUND(sel.maxalt) AS alt,
  ARRAY_AGG(ARRAY_CONSTRUCT(ROUND(o.LO,3), ROUND(o.LA,3), ROUND(COALESCE(o.AB,0)), o.s)) WITHIN GROUP (ORDER BY o.s) AS path
FROM sel JOIN one o ON o.H = sel.H GROUP BY 1,2,3,4,5,6;

-- mkt-opencellid-hex.json : terrestrial cell towers aggregated to H3 res-3 cells
WITH t AS (SELECT H3_LATLNG_TO_CELL_STRING(LAT::FLOAT, LON::FLOAT, 3) hex, RADIO, MCC, CELL_RANGE
           FROM MKT_OPENCELLID.PUBLIC.RAW_CELL_TOWERS WHERE LAT BETWEEN -85 AND 85 AND LON BETWEEN -180 AND 180)
SELECT hex, COUNT(*) n, COUNT_IF(RADIO='GSM') gsm, COUNT_IF(RADIO='UMTS') umts, COUNT_IF(RADIO='LTE') lte, COUNT_IF(RADIO='NR') nr,
  MODE(MCC) mcc, ROUND(MEDIAN(CELL_RANGE)) med_range
FROM t GROUP BY hex;

-- mkt-lli-hormuz-tracks.json : AIS vessel tracks (one point per 10 min) + vessel metadata aggregated over all messages
WITH a AS (
  SELECT 'feb' snap, MMSI, VESSEL_NAME, TYPE_CARGO, SPEED_OVER_GROUND sog, NAVIGATION_STATUS nav, DESTINATION dest, DRAUGHT dr, LATITUDE lat, LONGITUDE lon,
         DATEDIFF('second','2026-02-10 05:00:00'::TIMESTAMP_NTZ, TIMESTAMP) s
  FROM MKT_LLI_HORMUZ.MARKETPLACE_LISTINGS_SCHEMA.SEAORBIS_HORMUZ_20260210_SAMPLE_DATA_SV
  UNION ALL
  SELECT 'mar', MMSI, VESSEL_NAME, TYPE_CARGO, SPEED_OVER_GROUND, NAVIGATION_STATUS, DESTINATION, DRAUGHT, LATITUDE, LONGITUDE,
         DATEDIFF('second','2026-03-15 05:00:00'::TIMESTAMP_NTZ, TIMESTAMP)
  FROM MKT_LLI_HORMUZ.MARKETPLACE_LISTINGS_SCHEMA.SEAORBIS_HORMUZ_20260315_SAMPLE_DATA_SV),
meta AS (SELECT snap, MMSI, MAX(VESSEL_NAME) name, MODE(TYPE_CARGO) typ, ROUND(AVG(sog),1) sog, MODE(nav) nav, MAX(dest) dest, MAX(dr) draught FROM a GROUP BY 1, 2),
p AS (SELECT * FROM a WHERE lat IS NOT NULL AND lon IS NOT NULL AND lat <> 0
      QUALIFY ROW_NUMBER() OVER (PARTITION BY snap, MMSI, FLOOR(s/600) ORDER BY s) = 1)
SELECT p.snap, p.MMSI AS mmsi, m.name, m.typ, m.sog, m.nav, m.dest, m.draught,
  ARRAY_AGG(ARRAY_CONSTRUCT(ROUND(p.lon,4), ROUND(p.lat,4), p.s)) WITHIN GROUP (ORDER BY p.s) AS path
FROM p JOIN meta m ON m.snap = p.snap AND m.MMSI = p.MMSI
GROUP BY p.snap, p.MMSI, m.name, m.typ, m.sog, m.nav, m.dest, m.draught;

-- mkt-ambee-disasters.json
SELECT "event_id" id, "event_type" typ, "event_name" name, TO_VARCHAR("date") dt, "lat" lat, COALESCE("lng","lon") lon,
       "country_code" cc, "source" src, "alert_level" alert, "city" city, "state" st, "continent" cont
FROM MKT_AMBEE_DISASTERS.ND.ND_ACTUALS WHERE "lat" IS NOT NULL;

-- mkt-fema-nri-counties.json
SELECT STCOFIPS fips, COUNTY county, STATEABBRV st, POPULATION pop, ROUND(BUILDVALUE) bv, ROUND(RISK_SCORE,1) risk, RISK_RATNG rating,
       ROUND(EAL_VALT) eal, ROUND(SOVI_SCORE,1) sovi, ROUND(RESL_SCORE,1) resl, ROUND(HRCN_RISKS,1) hrcn, ROUND(WFIR_RISKS,1) wfir,
       ROUND(ERQK_RISKS,1) erqk, ROUND(CFLD_RISKS,1) cfld, ROUND(TRND_RISKS,1) trnd
FROM MKT_FEMA_NRI.NRI_SCH.NRI_COUNTIES;
