-- Scenario ML: setup. Run as ACCOUNTADMIN in your own account.
-- Run in order: 01_setup.sql -> 02_training_data.sql -> 03_train.sql -> node scripts/ml/04_export.mjs -> node scripts/ml/05_parity.mjs
USE ROLE ACCOUNTADMIN;
USE WAREHOUSE STRATOSIGNAL_MESH_WH;

CREATE SCHEMA IF NOT EXISTS STRATOSIGNAL_MESH.ML
  COMMENT = 'Scenario ML for the Launch Control and Grid Goes Dark tabs: training tables (real Marketplace features + SIMULATED outcomes), Model Registry models, exported trees';
USE SCHEMA STRATOSIGNAL_MESH.ML;

CREATE STAGE IF NOT EXISTS ML_STAGE COMMENT = 'Exported XGBoost trees (JSON) and training metrics for in-browser scoring';

-- Terrestrial cell towers at H3 resolution 5 (~250 km2 cells) for the two scenario regions:
-- Gulf Coast / Southeast (hurricanes) and California (earthquakes). Source: OpenCelliD via Snowflake Marketplace.
CREATE OR REPLACE TABLE TOWER_HEX_R5 COMMENT = 'OpenCelliD towers per H3 res-5 cell, Gulf/Southeast + California (MARKETPLACE)' AS
WITH t AS (
  SELECT LAT::FLOAT lat, LON::FLOAT lon, RADIO
  FROM MKT_OPENCELLID.PUBLIC.RAW_CELL_TOWERS
  WHERE (LAT BETWEEN 24 AND 36.5 AND LON BETWEEN -100 AND -75)
     OR (LAT BETWEEN 32 AND 42.2 AND LON BETWEEN -125 AND -114)
)
SELECT H3_LATLNG_TO_CELL_STRING(lat, lon, 5) AS HEX,
       IFF(AVG(lon) < -110, 'CA', 'GULF') AS REGION,
       COUNT(*) AS N,
       COUNT_IF(RADIO IN ('LTE', 'NR')) AS N_4G5G,
       ROUND(LN(1 + COUNT(*)), 4) AS TOWER_LOG
FROM t GROUP BY 1;

-- The app role scores the registered models live (Verify in Snowflake) and reads the training tables.
GRANT USAGE ON SCHEMA STRATOSIGNAL_MESH.ML TO ROLE STRATOSIGNAL_MESH_APP;
GRANT SELECT ON ALL TABLES IN SCHEMA STRATOSIGNAL_MESH.ML TO ROLE STRATOSIGNAL_MESH_APP;
GRANT SELECT ON FUTURE TABLES IN SCHEMA STRATOSIGNAL_MESH.ML TO ROLE STRATOSIGNAL_MESH_APP;
GRANT USAGE ON FUTURE MODELS IN SCHEMA STRATOSIGNAL_MESH.ML TO ROLE STRATOSIGNAL_MESH_APP;
