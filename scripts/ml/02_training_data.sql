-- Scenario ML: training tables. Features are REAL where they can be (FEMA NRI county risk scores and OpenCelliD tower
-- density from the Snowflake Marketplace); the hazard exposure is sampled from physically-motivated ranges and the
-- OUTCOMES (scrub / tower offline / restore hours) are SIMULATED from documented rules plus noise. No real outage labels
-- are used: the models learn these rules from data, which is what the demo shows. DATA_CLASS marks every row.
USE ROLE ACCOUNTADMIN;
USE WAREHOUSE STRATOSIGNAL_MESH_WH;
USE SCHEMA STRATOSIGNAL_MESH.ML;

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Launch attempts: weather at T-0 by site -> SCRUB. Site order matches src/tabs/launch/sites.ts:
--    0 LC-1 Mahia NZ, 1 LC-2 Wallops VA, 2 Vandenberg SLC-4E CA, 3 Cape Canaveral SLC-40 FL, 4 Kourou FG.
--    70% of rows follow each site's climatology, 30% span the full slider range so every setting is covered.
--    Scrub rules are modelled on launch-commit-criteria style limits (ground wind/gusts, upper-level wind shear,
--    precipitation/lightning, thick cloud, cold and heat limits, saturation).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE TABLE STRATOSIGNAL_MESH.ML.LAUNCH_ATTEMPTS COMMENT = 'SIMULATED launch attempts: weather features -> SCRUB label (rules + noise)' AS
WITH clim AS (
  SELECT * FROM VALUES
    (0, 58, 10, 76, 14, 7, 70, 30, 30, 22, 45, 25, 0.10),
    (1, 58, 17, 68, 12, 6, 95, 35, 28, 20, 40, 25, 0.20),
    (2, 62,  8, 76, 11, 6, 60, 25, 12, 12, 58, 30, 0.00),
    (3, 77, 10, 77, 12, 6, 55, 30, 38, 25, 40, 25, 0.15),
    (4, 84,  4, 84,  9, 4, 35, 18, 48, 25, 50, 25, -0.10)
  AS c(SITE_IDX, T_MU, T_SD, H_MU, W_MU, W_SD, U_MU, U_SD, P_MU, P_SD, C_MU, C_SD, SITE_OFF)
),
g AS (
  SELECT UNIFORM(0, 4, RANDOM()) AS SITE_IDX, UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()) < 0.7 AS IN_CLIM,
         UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()) AS U1, UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()) AS U2,
         UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()) AS U3, UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()) AS U4,
         UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()) AS U5, UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()) AS U6,
         NORMAL(0, 1, RANDOM()) AS Z1, NORMAL(0, 1, RANDOM()) AS Z2, NORMAL(0, 1, RANDOM()) AS Z3,
         NORMAL(0, 1, RANDOM()) AS Z4, NORMAL(0, 1, RANDOM()) AS Z5, NORMAL(0, 1, RANDOM()) AS Z6,
         ABS(NORMAL(7, 4, RANDOM())) AS GUST_ADD, NORMAL(0, 0.45, RANDOM()) AS NOISE, UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()) AS DRAW
  FROM TABLE(GENERATOR(ROWCOUNT => 60000))
),
f AS (
  SELECT g.SITE_IDX, c.SITE_OFF, g.NOISE, g.DRAW, g.GUST_ADD,
    ROUND(LEAST(115, GREATEST(-10, IFF(g.IN_CLIM, c.T_MU + c.T_SD * g.Z1, -10 + 125 * g.U1))), 1) AS TEMP_F,
    ROUND(LEAST(100, GREATEST(5, IFF(g.IN_CLIM, c.H_MU + 12 * g.Z2, 5 + 95 * g.U2))), 1) AS HUMIDITY_PCT,
    ROUND(LEAST(70, GREATEST(0, IFF(g.IN_CLIM, c.W_MU + c.W_SD * g.Z3, 70 * g.U3))), 1) AS WIND_MPH,
    ROUND(LEAST(220, GREATEST(0, IFF(g.IN_CLIM, c.U_MU + c.U_SD * g.Z4, 220 * g.U4))), 1) AS UPPER_WIND_KT,
    ROUND(LEAST(100, GREATEST(0, IFF(g.IN_CLIM, c.P_MU + c.P_SD * g.Z5, 100 * g.U5))), 1) AS PRECIP_PCT,
    ROUND(LEAST(100, GREATEST(0, IFF(g.IN_CLIM, c.C_MU + c.C_SD * g.Z6, 100 * g.U6))), 1) AS CLOUD_LOW_PCT
  FROM g JOIN clim c ON c.SITE_IDX = g.SITE_IDX
)
SELECT SITE_IDX::FLOAT AS SITE_IDX, TEMP_F, HUMIDITY_PCT, WIND_MPH,
       ROUND(LEAST(100, WIND_MPH + GUST_ADD), 1) AS GUST_MPH, UPPER_WIND_KT, PRECIP_PCT, CLOUD_LOW_PCT,
       IFF(DRAW < 1 / (1 + EXP(-(
            -3.4
            + 0.24 * GREATEST(0, WIND_MPH - 22)
            + 0.16 * GREATEST(0, LEAST(100, WIND_MPH + GUST_ADD) - 30)
            + 0.055 * GREATEST(0, UPPER_WIND_KT - 90)
            + 0.065 * GREATEST(0, PRECIP_PCT - 35)
            + 0.035 * GREATEST(0, CLOUD_LOW_PCT - 70)
            + 0.26 * GREATEST(0, 40 - TEMP_F)
            + 0.16 * GREATEST(0, TEMP_F - 98)
            + 0.05 * GREATEST(0, HUMIDITY_PCT - 92)
            + SITE_OFF + NOISE))), 1, 0) AS SCRUB,
       'SIMULATED' AS DATA_CLASS
FROM f;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Hurricane exposure per tower cell -> OFFLINE and RESTORE_HOURS.
--    Real: county FEMA NRI hurricane risk, coastal-flood risk (surge proxy), community resilience for Gulf/Southeast
--    counties; tower density sampled from STRATOSIGNAL_MESH.ML.TOWER_HEX_R5 (OpenCelliD).
--    Sampled: peak sustained wind at the cell, forward speed and storm size -> hours of tropical-storm and
--    hurricane-force wind; cell-site backup power hours.
--    Outcome rules: (a) grid power is lost (likelier above ~60 mph) for a time that grows with wind and shrinks with resilience - the site fails
--    when that outlasts its backup; (b) structural/backhaul damage above ~130 mph; (c) storm surge on coastal-flood
--    counties above ~90 mph. P(offline) = 1 - (1-a)(1-b)(1-c).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE TABLE STRATOSIGNAL_MESH.ML.HURRICANE_TOWER_OUTCOMES COMMENT = 'Real FEMA/OpenCelliD features x SIMULATED storm exposure -> SIMULATED OFFLINE/RESTORE_HOURS' AS
WITH cty AS (
  SELECT ROW_NUMBER() OVER (ORDER BY STCOFIPS) AS RN,
         COALESCE(HRCN_RISKS, 0) AS HRCN_RISK, COALESCE(CFLD_RISKS, 0) AS CFLD_RISK, COALESCE(RESL_SCORE, 50) AS RESILIENCE
  FROM MKT_FEMA_NRI.NRI_SCH.NRI_COUNTIES WHERE STATEABBRV IN ('TX', 'LA', 'MS', 'AL', 'FL', 'GA', 'SC', 'NC')
),
hx AS (SELECT ROW_NUMBER() OVER (ORDER BY HEX) AS RN, TOWER_LOG FROM STRATOSIGNAL_MESH.ML.TOWER_HEX_R5 WHERE REGION = 'GULF'),
n AS (SELECT (SELECT COUNT(*) FROM cty) AS NC, (SELECT COUNT(*) FROM hx) AS NH),
g AS (
  SELECT 1 + MOD(ABS(RANDOM()), n.NC) AS CRN, 1 + MOD(ABS(RANDOM()), n.NH) AS HRN,
         20 + 165 * POW(UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()), 1.25) AS PEAK,
         UNIFORM(5::FLOAT, 25::FLOAT, RANDOM()) AS FWD_MPH, UNIFORM(120::FLOAT, 380::FLOAT, RANDOM()) AS SIZE_MI,
         IFF(UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()) < 0.5, ARRAY_CONSTRUCT(0, 4, 8, 8, 24, 48, 72)[UNIFORM(0, 6, RANDOM())]::FLOAT, UNIFORM(0::FLOAT, 120::FLOAT, RANDOM())) AS BACKUP,
         UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()) AS DRAW, NORMAL(1, 0.18, RANDOM()) AS RNOISE
  FROM TABLE(GENERATOR(ROWCOUNT => 60000)), n
),
e AS (
  SELECT ROUND(g.PEAK, 1) AS PEAK_WIND_MPH,
         ROUND(IFF(g.PEAK > 39, LEAST(120, 1.5 * g.SIZE_MI / g.FWD_MPH * SQRT(1 - 39 / g.PEAK)), 0), 2) AS HOURS_TROPICAL,
         ROUND(IFF(g.PEAK > 74, LEAST(72, 0.55 * g.SIZE_MI / g.FWD_MPH * POW(1 - 74 / g.PEAK, 0.8)), 0), 2) AS HOURS_HURRICANE,
         c.CFLD_RISK, c.HRCN_RISK, c.RESILIENCE, h.TOWER_LOG, ROUND(g.BACKUP, 1) AS BACKUP_HOURS, g.DRAW, g.RNOISE
  FROM g JOIN cty c ON c.RN = g.CRN JOIN hx h ON h.RN = g.HRN
),
p AS (
  SELECT e.*,
    1 / (1 + EXP(-(PEAK_WIND_MPH - 62) / 9)) AS P_GRIDLOSS,
    IFF(PEAK_WIND_MPH > 45, (2 + 0.9 * (PEAK_WIND_MPH - 45) + 1.0 * HOURS_TROPICAL) * (1.35 - RESILIENCE / 125), 0) AS GRID_OUT_H,
    1 / (1 + EXP(-(PEAK_WIND_MPH - 132 + 0.12 * (HRCN_RISK - 50) - 0.10 * (RESILIENCE - 50) - 2.5 * (TOWER_LOG - 3)) / 9)) AS P_DAMAGE,
    POW(CFLD_RISK / 100, 1.4) * 0.75 / (1 + EXP(-(PEAK_WIND_MPH - 92) / 8)) AS P_SURGE
  FROM e
),
q AS (SELECT p.*, IFF(GRID_OUT_H > 0, P_GRIDLOSS / (1 + EXP(-(GRID_OUT_H - BACKUP_HOURS) / 4)), 0) AS P_POWER FROM p)
SELECT PEAK_WIND_MPH, HOURS_HURRICANE, HOURS_TROPICAL, CFLD_RISK, HRCN_RISK, RESILIENCE, TOWER_LOG, BACKUP_HOURS,
       ROUND(1 - (1 - P_POWER) * (1 - P_DAMAGE) * (1 - P_SURGE), 4) AS P_TRUE,
       IFF(DRAW < 1 - (1 - P_POWER) * (1 - P_DAMAGE) * (1 - P_SURGE), 1, 0) AS OFFLINE,
       ROUND(GREATEST(1, (P_POWER * GREATEST(2, GRID_OUT_H - BACKUP_HOURS) + P_DAMAGE * 110 + P_SURGE * 160) * RNOISE), 1) AS RESTORE_HOURS,
       'SIMULATED' AS DATA_CLASS
FROM q;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Earthquake shaking per tower cell -> OFFLINE.
--    Real: FEMA NRI earthquake risk + resilience for California counties; tower density from TOWER_HEX_R5 (CA).
--    Shaking: MMI = 1.5 M - 2.6 log10(sqrt(r^2 + h^2)) + 0.6 + 1.5 log2(soil amplification) + scatter, clipped 1-10
--    (the same relation the app uses in src/tabs/grid/quake.ts). Strong aftershocks: aftershocks that reach MMI >= 6
--    at the cell. Outcome rules: (a) structural damage around MMI 7.5+, worse with FEMA risk and repeated strong
--    aftershocks, better with redundancy; (b) grid power loss that outlasts backup.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE TABLE STRATOSIGNAL_MESH.ML.QUAKE_TOWER_OUTCOMES COMMENT = 'Real FEMA/OpenCelliD features x SIMULATED shaking -> SIMULATED OFFLINE' AS
WITH cty AS (
  SELECT ROW_NUMBER() OVER (ORDER BY STCOFIPS) AS RN, COALESCE(ERQK_RISKS, 0) AS ERQK_RISK, COALESCE(RESL_SCORE, 50) AS RESILIENCE
  FROM MKT_FEMA_NRI.NRI_SCH.NRI_COUNTIES WHERE STATEABBRV = 'CA'
),
hx AS (SELECT ROW_NUMBER() OVER (ORDER BY HEX) AS RN, TOWER_LOG FROM STRATOSIGNAL_MESH.ML.TOWER_HEX_R5 WHERE REGION = 'CA'),
n AS (SELECT (SELECT COUNT(*) FROM cty) AS NC, (SELECT COUNT(*) FROM hx) AS NH),
g AS (
  SELECT 1 + MOD(ABS(RANDOM()), n.NC) AS CRN, 1 + MOD(ABS(RANDOM()), n.NH) AS HRN,
         UNIFORM(4.5::FLOAT, 8.2::FLOAT, RANDOM()) AS M, 0.5 + 150 * POW(UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()), 1.6) AS R_KM,
         UNIFORM(4::FLOAT, 20::FLOAT, RANDOM()) AS DEPTH, UNIFORM(0.8::FLOAT, 1.8::FLOAT, RANDOM()) AS SOIL,
         NORMAL(0, 0.45, RANDOM()) AS SCATTER, UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()) AS U_AS,
         IFF(UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()) < 0.5, ARRAY_CONSTRUCT(0, 4, 8, 8, 24, 48, 72)[UNIFORM(0, 6, RANDOM())]::FLOAT, UNIFORM(0::FLOAT, 120::FLOAT, RANDOM())) AS BACKUP,
         UNIFORM(0::FLOAT, 1::FLOAT, RANDOM()) AS DRAW
  FROM TABLE(GENERATOR(ROWCOUNT => 60000)), n
),
e AS (
  SELECT ROUND(LEAST(10, GREATEST(1, 1.5 * g.M - 2.6 * LOG(10, SQRT(g.R_KM * g.R_KM + g.DEPTH * g.DEPTH)) + 0.6 + 1.5 * LOG(2, g.SOIL) + g.SCATTER)), 2) AS MMI,
         ROUND(g.M, 2) AS MAGNITUDE,
         LEAST(200, FLOOR(g.U_AS * 1.6 * POW(10, g.M - 5.6) * EXP(-g.R_KM / 18)))::FLOAT AS STRONG_AFTERSHOCKS,
         ROUND(g.SOIL, 3) AS SOIL_AMP, c.ERQK_RISK, c.RESILIENCE, h.TOWER_LOG, ROUND(g.BACKUP, 1) AS BACKUP_HOURS, g.DRAW
  FROM g JOIN cty c ON c.RN = g.CRN JOIN hx h ON h.RN = g.HRN
),
p AS (
  SELECT e.*,
    1 / (1 + EXP(-(MMI - 7.6 + 0.012 * (ERQK_RISK - 50) - 0.01 * (RESILIENCE - 50) - 0.22 * (TOWER_LOG - 3) + 0.05 * LEAST(STRONG_AFTERSHOCKS, 20) + 0.15 * (MAGNITUDE - 6.5)) / 0.45)) AS P_DAMAGE,
    1 / (1 + EXP(-(MMI - 6.6) / 0.5)) AS P_GRIDLOSS,
    IFF(MMI > 5.5, (3 + 14 * POW(MMI - 5.5, 1.6)) * (1.35 - RESILIENCE / 125), 0) AS GRID_OUT_H
  FROM e
),
q AS (SELECT p.*, IFF(GRID_OUT_H > 0, P_GRIDLOSS / (1 + EXP(-(GRID_OUT_H - BACKUP_HOURS) / 3)), 0) AS P_POWER FROM p)
SELECT MMI, MAGNITUDE, STRONG_AFTERSHOCKS, SOIL_AMP, ERQK_RISK, RESILIENCE, TOWER_LOG, BACKUP_HOURS,
       ROUND(1 - (1 - P_DAMAGE) * (1 - P_POWER), 4) AS P_TRUE,
       IFF(DRAW < 1 - (1 - P_DAMAGE) * (1 - P_POWER), 1, 0) AS OFFLINE,
       'SIMULATED' AS DATA_CLASS
FROM q;
