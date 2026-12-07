-- Ask Mesh: make FORECAST_SUBSCRIBERS fast and sane for live demos.
-- ML FORECAST inference takes ~30 s per call, but the model and its 11 reported quarters are static, so precompute every
-- series once into SUBS_FORECAST_CACHE. With so little history the model can misbehave (negative subscribers, or a flat
-- line through a clearly growing series), so each series is sanity-checked and falls back to a labelled linear trend on
-- the last 6 reported quarters. The procedure reads the cache and only calls the model when a series is missing.
-- Re-run this script after retraining SUBS_FORECAST_MODEL.
USE ROLE ACCOUNTADMIN;
USE WAREHOUSE STRATOSIGNAL_MESH_WH;
USE SCHEMA STRATOSIGNAL_MESH.CORE;

CREATE OR REPLACE TEMPORARY TABLE _ML AS
SELECT SERIES::STRING AS SEGMENT, TS, FORECAST, LOWER_BOUND, UPPER_BOUND
FROM TABLE(SUBS_FORECAST_MODEL!FORECAST(FORECASTING_PERIODS => 12));

CREATE OR REPLACE TEMPORARY TABLE _HIST AS
SELECT SEGMENT, TS, SUBSCRIBERS_K,
  ROW_NUMBER() OVER (PARTITION BY SEGMENT ORDER BY TS) AS T,
  COUNT(*) OVER (PARTITION BY SEGMENT) AS N
FROM SUBSCRIBER_SERIES_V;

CREATE OR REPLACE TEMPORARY TABLE _LAST AS
SELECT SEGMENT, MAX_BY(SUBSCRIBERS_K, TS) AS LAST_K,
  MAX_BY(SUBSCRIBERS_K, TS) / NULLIF(MAX(IFF(T = N - 4, SUBSCRIBERS_K, NULL)), 0) - 1 AS YOY
FROM _HIST GROUP BY SEGMENT;

-- ML output is kept only if it stays positive, within +/-50% of the last reported value, and is not flat while the
-- series moved more than 3% over the last year.
CREATE OR REPLACE TEMPORARY TABLE _OK AS
SELECT m.SEGMENT,
  NOT (MIN(m.FORECAST) <= 0
       OR MAX(ABS(m.FORECAST / l.LAST_K - 1)) > 0.5
       OR (MAX(m.FORECAST) - MIN(m.FORECAST) < 0.001 * ANY_VALUE(l.LAST_K) AND ABS(ANY_VALUE(l.YOY)) > 0.03)) AS ML_OK
FROM _ML m JOIN _LAST l ON l.SEGMENT = m.SEGMENT
GROUP BY m.SEGMENT;

CREATE OR REPLACE TEMPORARY TABLE _LIN AS
SELECT fit.SEGMENT,
  LAST_DAY(DATEADD('month', 3 * g.K, fit.LAST_TS))::TIMESTAMP_NTZ AS TS,
  fit.A + fit.B * (fit.N + g.K) AS FORECAST,
  fit.A + fit.B * (fit.N + g.K) - 1.96 * fit.SD * SQRT(g.K) AS LOWER_BOUND,
  fit.A + fit.B * (fit.N + g.K) + 1.96 * fit.SD * SQRT(g.K) AS UPPER_BOUND
FROM (
  SELECT SEGMENT, REGR_SLOPE(SUBSCRIBERS_K, T) AS B, REGR_INTERCEPT(SUBSCRIBERS_K, T) AS A, MAX(T) AS N, MAX(TS) AS LAST_TS, STDDEV(D) AS SD
  FROM (SELECT h.*, SUBSCRIBERS_K - LAG(SUBSCRIBERS_K) OVER (PARTITION BY SEGMENT ORDER BY TS) AS D FROM _HIST h)
  WHERE T > N - 6
  GROUP BY SEGMENT) fit,
  (SELECT SEQ4() + 1 AS K FROM TABLE(GENERATOR(ROWCOUNT => 12))) g;

CREATE OR REPLACE TABLE SUBS_FORECAST_CACHE COMMENT = 'Precomputed subscriber forecasts (12 quarters per series) for FORECAST_SUBSCRIBERS: ML FORECAST where it passes sanity checks, else a linear trend' AS
SELECT m.SEGMENT, m.TS, m.FORECAST, m.LOWER_BOUND, m.UPPER_BOUND,
  'Snowflake ML FORECAST (SUBS_FORECAST_MODEL)' AS METHOD, CURRENT_TIMESTAMP() AS COMPUTED_AT
FROM _ML m JOIN _OK o ON o.SEGMENT = m.SEGMENT WHERE o.ML_OK
UNION ALL
SELECT l.SEGMENT, l.TS, l.FORECAST, l.LOWER_BOUND, l.UPPER_BOUND,
  'Linear trend on the last 6 reported quarters (ML FORECAST output failed sanity checks on this short series)', CURRENT_TIMESTAMP()
FROM _LIN l LEFT JOIN _OK o ON o.SEGMENT = l.SEGMENT WHERE NOT COALESCE(o.ML_OK, FALSE);

CREATE OR REPLACE PROCEDURE FORECAST_SUBSCRIBERS(SEGMENT STRING, HORIZON_QUARTERS NUMBER, PNT_UPLIFT_PCT FLOAT)
RETURNS VARIANT
LANGUAGE SQL
COMMENT = 'Projects StratoSignal billable subscribers (thousands) per segment for N future quarters with Snowflake ML FORECAST trained on reported Q1 2024-Q3 2026 data. Returns baseline and scenario in one call. Optional PNT_UPLIFT_PCT applies an illustrative scenario uplift (e.g. rising GNSS jamming driving PNT/IoT adoption).'
AS
$$
DECLARE
  seg STRING DEFAULT COALESCE(NULLIF(TRIM(:SEGMENT), ''), 'Total billable');
  h NUMBER DEFAULT LEAST(GREATEST(COALESCE(:HORIZON_QUARTERS, 5), 1), 12);
  uplift FLOAT DEFAULT COALESCE(:PNT_UPLIFT_PCT, 0);
  method STRING DEFAULT 'Snowflake ML FORECAST (SUBS_FORECAST_MODEL)';
  n NUMBER DEFAULT 0;
  cached_method STRING;
  res VARIANT;
BEGIN
  -- Normalise common phrasings to reported segment names.
  seg := CASE
    WHEN seg ILIKE '%iot%' AND seg ILIKE '%gov%' THEN 'Government IoT'
    WHEN seg ILIKE '%iot%' THEN 'Commercial IoT'
    WHEN seg ILIKE '%broadband%' OR seg ILIKE '%stratus%' THEN 'Commercial broadband'
    WHEN seg ILIKE '%voice%' AND seg ILIKE '%gov%' THEN 'Government voice & data'
    WHEN seg ILIKE '%voice%' THEN 'Commercial voice & data'
    WHEN seg ILIKE '%total%' OR seg ILIKE '%all%' THEN 'Total billable'
    ELSE seg END;

  CREATE OR REPLACE TEMPORARY TABLE _FC (TS TIMESTAMP_NTZ, FORECAST FLOAT, LOWER_BOUND FLOAT, UPPER_BOUND FLOAT);
  INSERT INTO _FC
    SELECT TS, FORECAST, LOWER_BOUND, UPPER_BOUND FROM STRATOSIGNAL_MESH.CORE.SUBS_FORECAST_CACHE
    WHERE SEGMENT = :seg
    QUALIFY ROW_NUMBER() OVER (ORDER BY TS) <= :h;
  SELECT COUNT(*) INTO :n FROM _FC;
  SELECT MAX(METHOD) INTO :cached_method FROM STRATOSIGNAL_MESH.CORE.SUBS_FORECAST_CACHE WHERE SEGMENT = :seg;
  IF (n > 0) THEN
    method := cached_method;
  END IF;

  IF (n = 0) THEN
    BEGIN
      EXECUTE IMMEDIATE 'INSERT INTO _FC SELECT TS, FORECAST, LOWER_BOUND, UPPER_BOUND FROM TABLE(STRATOSIGNAL_MESH.CORE.SUBS_FORECAST_MODEL!FORECAST(SERIES_VALUE => TO_VARIANT(''' || REPLACE(seg, '''', '''''') || '''), FORECASTING_PERIODS => ' || h || '))';
    EXCEPTION
      WHEN OTHER THEN
        method := 'Linear trend fallback (ML FORECAST unavailable for this series)';
        INSERT INTO _FC
        SELECT LAST_DAY(DATEADD('month', 3 * g.K, fit.LAST_TS)), fit.A + fit.B * (fit.N + g.K), NULL, NULL
        FROM (SELECT REGR_SLOPE(SUBSCRIBERS_K, T) AS B, REGR_INTERCEPT(SUBSCRIBERS_K, T) AS A, MAX(T) AS N, MAX(TS) AS LAST_TS
              FROM (SELECT TS, SUBSCRIBERS_K, ROW_NUMBER() OVER (ORDER BY TS) AS T FROM STRATOSIGNAL_MESH.CORE.SUBSCRIBER_SERIES_V WHERE SEGMENT = :seg)) fit,
             (SELECT SEQ4() + 1 AS K FROM TABLE(GENERATOR(ROWCOUNT => 12))) g
        WHERE g.K <= :h;
    END;
  END IF;

  SELECT OBJECT_CONSTRUCT(
    'segment', :seg,
    'unit', 'billable subscribers, thousands',
    'method', :method,
    'scenario_uplift_pct', :uplift,
    'history_note', 'Trained on 11 reported quarters (Q1 2024 - Q3 2026, fictional StratoSignal results). Short history: treat as directional.',
    'scenario_note', IFF(:uplift <> 0, 'Scenario uplift is illustrative (e.g. rising GNSS jamming accelerating PNT/IoT adoption); it is applied linearly across the horizon and is not a company forecast.', 'Baseline model output, no scenario uplift.'),
    'history', hh.HIST,
    'forecast', ff.FC,
    'data_class', 'FORECAST (derived from REPORTED data)') INTO :res
  FROM (SELECT ARRAY_AGG(OBJECT_CONSTRUCT('quarter_end', TS::DATE, 'subscribers_k', SUBSCRIBERS_K, 'type', 'reported')) WITHIN GROUP (ORDER BY TS) AS HIST
        FROM STRATOSIGNAL_MESH.CORE.SUBSCRIBER_SERIES_V WHERE SEGMENT = :seg) hh,
       (SELECT ARRAY_AGG(OBJECT_CONSTRUCT(
                 'quarter_end', LAST_DAY(TS::DATE),
                 'baseline_k', ROUND(FORECAST, 1),
                 'scenario_k', ROUND(FORECAST * (1 + (:uplift / 100) * (IDX / :h)), 1),
                 'lower_k', ROUND(LOWER_BOUND, 1), 'upper_k', ROUND(UPPER_BOUND, 1), 'type', 'forecast')) WITHIN GROUP (ORDER BY TS) AS FC
        FROM (SELECT f.*, ROW_NUMBER() OVER (ORDER BY TS) AS IDX FROM _FC f)) ff;
  RETURN res;
END;
$$;

GRANT USAGE ON PROCEDURE FORECAST_SUBSCRIBERS(STRING, NUMBER, FLOAT) TO ROLE STRATOSIGNAL_MESH_APP;
GRANT SELECT ON TABLE SUBS_FORECAST_CACHE TO ROLE STRATOSIGNAL_MESH_APP;
SELECT SEGMENT, COUNT(*) AS QUARTERS, MIN(TS) AS FIRST_Q, MAX(TS) AS LAST_Q FROM SUBS_FORECAST_CACHE GROUP BY SEGMENT ORDER BY SEGMENT;
CALL FORECAST_SUBSCRIBERS('iot', 5, 10);
