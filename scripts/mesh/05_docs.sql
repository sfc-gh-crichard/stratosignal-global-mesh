-- Ask Mesh: document corpus + Cortex Search.
--   SYNTHETIC: incident reports, support tickets, partner contracts, AeroTrace data-service agreements.
--              Seeds are built from REAL query results (Marketplace + synthetic accounts); AI_COMPLETE writes the prose
--              from those facts only. Every synthetic doc carries DATA_CLASS = 'SYNTHETIC'.
USE ROLE ACCOUNTADMIN;
USE WAREHOUSE STRATOSIGNAL_MESH_WH;
USE SCHEMA STRATOSIGNAL_MESH.DOCS;

CREATE OR REPLACE TABLE DOCUMENTS (
  DOC_ID STRING, TITLE STRING, DOC_TYPE STRING, DOC_DATE DATE, DATA_CLASS STRING, SOURCE_URL STRING,
  CUSTOMER_NAME STRING, REGION STRING, BODY STRING
) COMMENT = 'Ask Mesh document corpus: synthetic internal documents (StratoSignal is fictional)';

-- ---------- synthetic seeds ----------
CREATE OR REPLACE TEMPORARY TABLE SEEDS (DOC_ID STRING, DOC_TYPE STRING, TITLE STRING, DOC_DATE DATE, CUSTOMER_NAME STRING, REGION STRING, WORDS NUMBER, FACTS VARIANT);

SET HMZ = (SELECT OBJECT_CONSTRUCT('vessels_feb10', COUNT_IF(SNAPSHOT='Feb 10 2026'), 'vessels_mar15', COUNT_IF(SNAPSHOT='Mar 15 2026'),
  'spoof_like_feb10', COUNT_IF(SNAPSHOT='Feb 10 2026' AND SPOOF_LIKE), 'spoof_like_mar15', COUNT_IF(SNAPSHOT='Mar 15 2026' AND SPOOF_LIKE),
  'source', 'Lloyds List Intelligence AIS sample (Snowflake Marketplace), one hour per snapshot')::STRING FROM STRATOSIGNAL_MESH.MKT.HORMUZ_VESSELS);

-- 1+2. Hormuz spoofing: incident report + support ticket per most-affected maritime customer
CREATE OR REPLACE TEMPORARY TABLE HMZ_CUST AS
SELECT c.CUSTOMER_ID, c.CUSTOMER_NAME, c.REGION, c.COUNTRY, p.PARTNER_NAME,
  COUNT_IF(h.SNAPSHOT='Feb 10 2026') AS vessels_feb, COUNT_IF(h.SNAPSHOT='Mar 15 2026') AS vessels_mar,
  COUNT_IF(h.SNAPSHOT='Mar 15 2026' AND h.SPOOF_LIKE) AS spoof_mar, MAX(IFF(h.SNAPSHOT='Mar 15 2026', h.MAX_JUMP_KM, NULL)) AS max_jump_km,
  MAX(IFF(h.SNAPSHOT='Mar 15 2026', h.MAX_IMPLIED_SPEED_KN, NULL)) AS max_kn,
  ARRAY_SLICE(ARRAY_AGG(DISTINCT IFF(h.SNAPSHOT='Mar 15 2026' AND h.SPOOF_LIKE, COALESCE(h.VESSEL_NAME, 'MMSI ' || h.MMSI), NULL)), 0, 4) AS vessels
FROM STRATOSIGNAL_MESH.SYNTH.CUSTOMER_ASSETS a
JOIN STRATOSIGNAL_MESH.SYNTH.CUSTOMERS c ON c.CUSTOMER_ID = a.CUSTOMER_ID
JOIN STRATOSIGNAL_MESH.SYNTH.PARTNERS p ON p.PARTNER_ID = c.PARTNER_ID
JOIN STRATOSIGNAL_MESH.MKT.HORMUZ_VESSELS h ON h.MMSI = a.ASSET_REF AND a.ASSET_TYPE = 'Vessel'
GROUP BY 1, 2, 3, 4, 5;

INSERT INTO SEEDS
SELECT 'INC-HMZ-' || LPAD(ROW_NUMBER() OVER (ORDER BY spoof_mar DESC, CUSTOMER_ID), 3, '0'), 'incident_report',
  'GNSS spoofing affecting ' || CUSTOMER_NAME || ' fleet in the Strait of Hormuz', DATEADD('day', MOD(ABS(HASH(CUSTOMER_ID)), 4), '2026-03-15'::DATE),
  CUSTOMER_NAME, 'Strait of Hormuz', 260,
  OBJECT_CONSTRUCT('customer', CUSTOMER_NAME, 'customer_region', REGION, 'channel_partner', PARTNER_NAME,
    'customer_vessels_seen_feb10', vessels_feb, 'customer_vessels_seen_mar15', vessels_mar, 'customer_vessels_with_impossible_position_jumps_mar15', spoof_mar,
    'largest_position_jump_km', max_jump_km, 'max_implied_speed_knots', max_kn, 'affected_vessel_names', vessels,
    'strait_wide_context', PARSE_JSON($HMZ), 'stratosignal_services_on_vessels', 'Stratus broadband, GMDSS, LRIT position reporting; StratoSignal PNT trial offered',
    'detection_method', 'Consecutive 10-minute AIS positions implying > 60 knots over > 20 km')
FROM HMZ_CUST WHERE spoof_mar > 0 QUALIFY ROW_NUMBER() OVER (ORDER BY spoof_mar DESC, CUSTOMER_ID) <= 8;

INSERT INTO SEEDS
SELECT 'TCK-MAR-' || LPAD(ROW_NUMBER() OVER (ORDER BY spoof_mar DESC, CUSTOMER_ID), 3, '0'), 'support_ticket',
  CUSTOMER_NAME || ': crew reports AIS/ECDIS position jumps near Hormuz', DATEADD('day', 2 + MOD(ABS(HASH(CUSTOMER_ID, 't')), 5), '2026-03-15'::DATE),
  CUSTOMER_NAME, 'Strait of Hormuz', 170,
  OBJECT_CONSTRUCT('customer', CUSTOMER_NAME, 'opened_via_partner', PARTNER_NAME, 'priority', IFF(spoof_mar >= 3, 'P1', 'P2'),
    'symptom', 'Bridge crews see own-ship and nearby targets jump inland or across the strait; GPS-derived position untrustworthy',
    'affected_vessel_names', vessels, 'vessels_with_jumps', spoof_mar, 'largest_position_jump_km', max_jump_km,
    'requested', 'Confirm StratoSignal LRIT/SSAS reports are unaffected; trial of StratoSignal PNT as GNSS-independent backup',
    'status', IFF(MOD(ABS(HASH(CUSTOMER_ID)), 3) = 0, 'Open - PNT trial scheduled', 'Resolved - workaround advised'))
FROM HMZ_CUST WHERE spoof_mar > 0 QUALIFY ROW_NUMBER() OVER (ORDER BY spoof_mar DESC, CUSTOMER_ID) <= 6;

-- 3+4. GPS interference hotspots: incident report per region + aviation tickets
CREATE OR REPLACE TEMPORARY TABLE GPS_REG AS
SELECT g.HOTSPOT_REGION, ROUND(100 * SUM(g.DEGRADED_AIRCRAFT) / SUM(g.AIRCRAFT), 1) AS pct_degraded,
  COUNT_IF(g.INTERFERENCE_LEVEL = 'High') AS high_cells, COUNT_IF(g.INTERFERENCE_LEVEL = 'Medium') AS medium_cells
FROM STRATOSIGNAL_MESH.MKT.GPS_INTERFERENCE_CELLS g WHERE g.HOTSPOT_REGION <> 'Rest of world' GROUP BY 1;
CREATE OR REPLACE TEMPORARY TABLE GPS_AV AS
SELECT r.HOTSPOT_REGION, c.CUSTOMER_ID, c.CUSTOMER_NAME, p.PARTNER_NAME, COUNT(*) AS aircraft, COUNT_IF(r.GPS_DEGRADED) AS degraded,
  ARRAY_SLICE(ARRAY_AGG(DISTINCT NULLIF(r.CALLSIGN, '')), 0, 4) AS callsigns
FROM STRATOSIGNAL_MESH.MKT.AIRCRAFT_REGION_PRESENCE r
JOIN STRATOSIGNAL_MESH.SYNTH.CUSTOMER_ASSETS a ON a.ASSET_REF = r.AIRCRAFT_ICAO AND a.ASSET_TYPE = 'Aircraft'
JOIN STRATOSIGNAL_MESH.SYNTH.CUSTOMERS c ON c.CUSTOMER_ID = a.CUSTOMER_ID
JOIN STRATOSIGNAL_MESH.SYNTH.PARTNERS p ON p.PARTNER_ID = c.PARTNER_ID
WHERE r.HOTSPOT_REGION <> 'Rest of world' GROUP BY 1, 2, 3, 4;

INSERT INTO SEEDS
SELECT 'INC-GNSS-' || LPAD(ROW_NUMBER() OVER (ORDER BY g.pct_degraded DESC), 3, '0'), 'incident_report',
  'GNSS interference advisory: ' || g.HOTSPOT_REGION, '2025-08-13'::DATE, NULL, g.HOTSPOT_REGION, 240,
  OBJECT_CONSTRUCT('region', g.HOTSPOT_REGION, 'pct_aircraft_reporting_degraded_nav_accuracy', g.pct_degraded, 'rest_of_world_pct', 1.5,
    'high_interference_cells', g.high_cells, 'medium_interference_cells', g.medium_cells,
    'observation_window', '2025-08-12 12:00-12:20 UTC, Wingbits ADS-B NACp (Snowflake Marketplace), GPSJam method',
    'customer_aircraft_seen_in_region', COALESCE(SUM(v.aircraft), 0), 'customer_aircraft_degraded', COALESCE(SUM(v.degraded), 0),
    'customers_affected', ARRAY_SLICE(ARRAY_AGG(DISTINCT v.CUSTOMER_NAME), 0, 4),
    'recommendation', 'Advise operators to cross-check GNSS; position StratoSignal PNT and Stratus aviation as GNSS-independent services')
FROM GPS_REG g LEFT JOIN GPS_AV v ON v.HOTSPOT_REGION = g.HOTSPOT_REGION
GROUP BY g.HOTSPOT_REGION, g.pct_degraded, g.high_cells, g.medium_cells;

INSERT INTO SEEDS
SELECT 'TCK-AVN-' || LPAD(ROW_NUMBER() OVER (ORDER BY degraded DESC, CUSTOMER_ID), 3, '0'), 'support_ticket',
  CUSTOMER_NAME || ': GPS integrity alerts over ' || HOTSPOT_REGION, DATEADD('day', 1 + MOD(ABS(HASH(CUSTOMER_ID)), 6), '2025-08-12'::DATE),
  CUSTOMER_NAME, HOTSPOT_REGION, 170,
  OBJECT_CONSTRUCT('customer', CUSTOMER_NAME, 'opened_via_partner', PARTNER_NAME, 'region', HOTSPOT_REGION,
    'customer_aircraft_in_region', aircraft, 'aircraft_reporting_degraded_nav_accuracy', degraded, 'example_callsigns', callsigns,
    'symptom', 'Crews report RAIM/integrity alerts and map shifts; ADS-B NACp dropped below 8',
    'requested', 'Guidance on StratoSignal Stratus aviation continuity and StratoSignal PNT evaluation', 'priority', IFF(degraded >= 2, 'P1', 'P2'))
FROM GPS_AV WHERE degraded > 0 QUALIFY ROW_NUMBER() OVER (ORDER BY degraded DESC, CUSTOMER_ID) <= 6;

-- 5. Gulf Coast hurricane-season exercise after-action (public safety customers, FEMA NRI counties)
SET HRCN = (SELECT ARRAY_AGG(OBJECT_CONSTRUCT('county', COUNTY_NAME || ', ' || STATE, 'hurricane_risk_score', HURRICANE_RISK_SCORE, 'expected_annual_loss_usd_m', ROUND(EXPECTED_ANNUAL_LOSS_USD / 1e6)))::STRING
  FROM (SELECT * FROM STRATOSIGNAL_MESH.MKT.US_COUNTY_RISK WHERE STATE IN ('TX', 'LA', 'FL', 'MS', 'AL') ORDER BY HURRICANE_RISK_SCORE DESC LIMIT 5));
INSERT INTO SEEDS
SELECT 'AAR-HRCN-' || LPAD(ROW_NUMBER() OVER (ORDER BY ANNUAL_CONTRACT_VALUE_MUSD DESC), 3, '0'), 'after_action_report',
  CUSTOMER_NAME || ': hurricane-season continuity exercise after-action', '2026-06-20'::DATE, CUSTOMER_NAME, 'US Gulf Coast', 230,
  OBJECT_CONSTRUCT('customer', CUSTOMER_NAME, 'exercise', 'Tabletop + field exercise simulating a Category 4 landfall on the Gulf Coast (simulated scenario)',
    'highest_hurricane_risk_counties_fema_nri', PARSE_JSON($HRCN),
    'observations', 'Simulated loss of terrestrial cell sites along the track; responders shifted to StratoSignal PTT and handsets; Stratus terminals at command posts',
    'stratosignal_products', STRATOSIGNAL_PRODUCTS, 'follow_ups', 'Pre-position additional StratoSignal PTT handsets; add SBM trackers to response vehicles')
FROM STRATOSIGNAL_MESH.SYNTH.CUSTOMERS WHERE SEGMENT = 'Government & public safety' AND REGION = 'Americas'
QUALIFY ROW_NUMBER() OVER (ORDER BY ANNUAL_CONTRACT_VALUE_MUSD DESC) <= 3;

-- 6. Network operations incidents (synthetic)
INSERT INTO SEEDS SELECT column1, 'incident_report', column2, column3::DATE, NULL, column4, 200, PARSE_JSON(column5) FROM VALUES
 ('INC-NET-001', 'Planned maintenance: Phoenix gateway antenna swap', '2026-05-06', 'Network', '{"site":"Phoenix, AZ gateway","impact":"Traffic rerouted via crosslinks to other gateways; no customer-visible outage","duration_hours":6,"note":"Synthetic network operations record"}'),
 ('INC-NET-002', 'Crosslink degradation on one plane-4 satellite', '2026-08-19', 'Network', '{"constellation":"66 operational StratoSignal NEXT satellites in 6 polar planes","event":"Intermittent forward crosslink drops on one satellite in plane 4","mitigation":"Traffic rerouted around the satellite; in-orbit spare evaluated","customer_impact":"Brief call drops in one region during handoffs","note":"Synthetic network operations record"}'),
 ('INC-NET-003', 'Svalbard ground station weather outage', '2026-01-28', 'Network', '{"site":"Svalbard TT&C/gateway","event":"Severe icing reduced antenna availability","mitigation":"Alternate gateway handled TT&C; mesh routing kept service up","customer_impact":"None reported","note":"Synthetic network operations record"}'),
 ('INC-NET-004', 'SBM latency spike during traffic surge', '2026-09-08', 'Network', '{"event":"SBM message latency rose during a traffic surge tied to a hurricane response exercise","peak_latency_seconds":38,"normal_latency_seconds":12,"resolution":"Capacity rebalanced across gateways","note":"Synthetic network operations record"}');

-- 7. Partner contract summaries (one per synthetic partner)
INSERT INTO SEEDS
SELECT 'CTR-' || p.PARTNER_ID, 'partner_contract', 'Partner agreement summary: ' || p.PARTNER_NAME, '2026-01-15'::DATE, NULL, p.PARTNER_REGION, 230,
  OBJECT_CONSTRUCT('partner', p.PARTNER_NAME, 'partner_type', p.PARTNER_TYPE, 'region', p.PARTNER_REGION,
    'customers_served', COUNT(c.CUSTOMER_ID), 'total_annual_contract_value_musd', ROUND(SUM(c.ANNUAL_CONTRACT_VALUE_MUSD), 2),
    'segments', ARRAY_AGG(DISTINCT c.SEGMENT), 'earliest_customer_renewal', MIN(c.CONTRACT_RENEWAL_DATE),
    'sla', '99.9% network availability; P1 response 1 hour', 'term', '3-year agreement renewing 2028-12-31',
    'pnt_clause', IFF(p.PARTNER_REGION IN ('EMEA', 'Middle East'), 'Includes StratoSignal PNT add-on resale rights from 2026', 'PNT add-on under negotiation'),
    'stratodirect', IFF(p.PARTNER_TYPE = 'StratoDirect carrier partner', 'Roaming agreement for StratoDirect devices', 'Not applicable'))
FROM STRATOSIGNAL_MESH.SYNTH.PARTNERS p LEFT JOIN STRATOSIGNAL_MESH.SYNTH.CUSTOMERS c ON c.PARTNER_ID = p.PARTNER_ID
GROUP BY p.PARTNER_ID, p.PARTNER_NAME, p.PARTNER_TYPE, p.PARTNER_REGION;

-- 8. IoT / StratoDirect tickets
INSERT INTO SEEDS
SELECT 'TCK-IOT-' || LPAD(ROW_NUMBER() OVER (ORDER BY ANNUAL_CONTRACT_VALUE_MUSD DESC), 3, '0'), 'support_ticket',
  CUSTOMER_NAME || ': ' || IFF(MOD(ROW_NUMBER() OVER (ORDER BY ANNUAL_CONTRACT_VALUE_MUSD DESC), 2) = 0, 'StratoDirect roaming trial questions', 'SM-300 tri-mode module firmware update'),
  '2026-10-0' || ROW_NUMBER() OVER (ORDER BY ANNUAL_CONTRACT_VALUE_MUSD DESC), CUSTOMER_NAME, REGION, 150,
  OBJECT_CONSTRUCT('customer', CUSTOMER_NAME, 'products', STRATOSIGNAL_PRODUCTS, 'segment', SEGMENT,
    'context', 'Customer scaling asset tracking; wants terrestrial + satellite failover; asks about StratoDirect roaming through a carrier partner',
    'status', 'Open', 'priority', 'P3')
FROM STRATOSIGNAL_MESH.SYNTH.CUSTOMERS WHERE SEGMENT = 'IoT & asset tracking'
QUALIFY ROW_NUMBER() OVER (ORDER BY ANNUAL_CONTRACT_VALUE_MUSD DESC) <= 4;

-- 9. AeroTrace data-service agreements (fictional air navigation service providers)
INSERT INTO SEEDS SELECT column1, 'aerotrace_agreement', column2, column3::DATE, column4, column5, 220, PARSE_JSON(column6) FROM VALUES
 ('AIR-AGR-001', 'AeroTrace space-based ADS-B data agreement: Borealis Air Navigation Services', '2026-08-01', 'Borealis Air Navigation Services', 'North Atlantic', '{"provider":"AeroTrace (wholly owned by StratoSignal since July 2, 2026)","customer":"Borealis Air Navigation Services (fictional ANSP)","service":"Space-based ADS-B surveillance for oceanic airspace","term_years":10,"term_end":"2036-07-31","annual_value_musd":14.5,"escalator":"2.5% per year","note":"Synthetic agreement for demo"}'),
 ('AIR-AGR-002', 'AeroTrace data agreement: Coral Sea ANSP', '2026-08-15', 'Coral Sea ANSP', 'South Pacific', '{"provider":"AeroTrace (StratoSignal)","customer":"Coral Sea ANSP (fictional)","service":"Oceanic surveillance + search-and-rescue aircraft locating","term_years":8,"term_end":"2034-08-14","annual_value_musd":6.2,"note":"Synthetic agreement for demo"}'),
 ('AIR-AGR-003', 'AeroTrace data agreement: Andean Regional Air Navigation', '2026-09-01', 'Andean Regional Air Navigation', 'South America', '{"provider":"AeroTrace (StratoSignal)","customer":"Andean Regional Air Navigation (fictional)","service":"Surveillance over mountainous terrain without radar","term_years":7,"term_end":"2033-08-31","annual_value_musd":4.8,"note":"Synthetic agreement for demo"}'),
 ('AIR-AGR-004', 'AeroTrace data agreement renewal: Gulf Aviation Data Exchange', '2026-09-20', 'Gulf Aviation Data Exchange', 'Middle East', '{"provider":"AeroTrace (StratoSignal)","customer":"Gulf Aviation Data Exchange (fictional)","service":"Flight tracking data feed for airlines and airports","term_years":5,"term_end":"2031-09-19","annual_value_musd":3.1,"renewal":"Renewed with GNSS-interference monitoring add-on","note":"Synthetic agreement for demo"}');

-- ---------- generate prose (facts only) ----------
INSERT INTO DOCUMENTS
SELECT DOC_ID, TITLE, DOC_TYPE, DOC_DATE, 'SYNTHETIC', 'synthetic://' || DOC_ID, CUSTOMER_NAME, REGION,
  AI_COMPLETE('claude-sonnet-4-5',
    'You are writing a SYNTHETIC internal document for a software demo about StratoSignal Communications (satellite network operator). ' ||
    'Document type: ' || DOC_TYPE || '. Title: ' || TITLE || '. Document ID: ' || DOC_ID || '. Date: ' || DOC_DATE::STRING || '. ' ||
    'Write about ' || WORDS || ' words of plain text (no markdown tables). Start with the title line, then short metadata lines (ID, date, and customer/region/priority/status where relevant), then 2-4 concise paragraphs. ' ||
    'Use ONLY the facts provided; do not invent additional numbers, names, or dates. Describe StratoSignal products accurately (Stratus, SBM, GMDSS, LRIT, SSAS, StratoSignal PNT, StratoDirect, PTT, AeroTrace). ' ||
    'End with the exact line: "Synthetic document created for demonstration purposes." FACTS (JSON): ' || FACTS::STRING)
FROM SEEDS;

-- ---------- chunk + index ----------
CREATE OR REPLACE TABLE DOC_CHUNKS COMMENT = 'Chunks of DOCUMENTS for Cortex Search (1,800 chars, 200 overlap)' AS
SELECT d.DOC_ID || '#' || c.INDEX AS CHUNK_ID, d.DOC_ID, d.TITLE, d.DOC_TYPE, d.DOC_DATE, d.DATA_CLASS, d.SOURCE_URL, d.CUSTOMER_NAME, d.REGION,
  c.INDEX AS CHUNK_INDEX, d.TITLE || ' (' || d.DOC_TYPE || ', ' || d.DOC_DATE::STRING || ')\n' || c.VALUE::STRING AS CHUNK_TEXT
FROM DOCUMENTS d,
LATERAL FLATTEN(INPUT => SNOWFLAKE.CORTEX.SPLIT_TEXT_RECURSIVE_CHARACTER(d.BODY, 'markdown', 1800, 200)) c;

CREATE OR REPLACE CORTEX SEARCH SERVICE MESH_DOCS_SEARCH
  ON CHUNK_TEXT
  ATTRIBUTES DOC_TYPE, DATA_CLASS, TITLE, CUSTOMER_NAME, REGION
  WAREHOUSE = STRATOSIGNAL_MESH_WH
  TARGET_LAG = '1 day'
  COMMENT = 'Ask Mesh: synthetic incidents, tickets, contracts'
AS SELECT CHUNK_TEXT, CHUNK_ID, DOC_ID, TITLE, DOC_TYPE, DOC_DATE::STRING AS DOC_DATE, DATA_CLASS, SOURCE_URL, CUSTOMER_NAME, REGION FROM DOC_CHUNKS;

GRANT USAGE ON CORTEX SEARCH SERVICE MESH_DOCS_SEARCH TO ROLE STRATOSIGNAL_MESH_APP;
SELECT DOC_TYPE, DATA_CLASS, COUNT(*) docs FROM DOCUMENTS GROUP BY 1, 2 ORDER BY 2, 1;
SELECT COUNT(*) chunks FROM DOC_CHUNKS;
