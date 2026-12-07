-- Ask Mesh: subscriber forecast tool.
-- Trains SNOWFLAKE.ML.FORECAST on REPORTED quarterly subscribers (Q1 2024 - Q3 2026) per segment + total,
-- and exposes FORECAST_SUBSCRIBERS(segment, horizon_quarters, pnt_uplift_pct) as an agent custom tool.
-- With only 11 quarterly points the model has little history; the procedure says so and falls back to a linear trend
-- if the model call fails.
USE ROLE ACCOUNTADMIN;
USE WAREHOUSE STRATOSIGNAL_MESH_WH;
USE SCHEMA STRATOSIGNAL_MESH.CORE;

CREATE OR REPLACE VIEW SUBSCRIBER_SERIES_V COMMENT = 'Reported billable subscribers (thousands) per segment plus total, one row per quarter end' AS
SELECT SEGMENT, PERIOD_END::TIMESTAMP_NTZ AS TS, SUBSCRIBERS_K FROM SUBSCRIBERS_BY_SEGMENT
UNION ALL
SELECT 'Total billable', PERIOD_END::TIMESTAMP_NTZ, TOTAL_BILLABLE_SUBS_K FROM QUARTERLY_SUMMARY;

CREATE OR REPLACE SNOWFLAKE.ML.FORECAST SUBS_FORECAST_MODEL(
  INPUT_DATA => TABLE(SUBSCRIBER_SERIES_V),
  SERIES_COLNAME => 'SEGMENT',
  TIMESTAMP_COLNAME => 'TS',
  TARGET_COLNAME => 'SUBSCRIBERS_K',
  CONFIG_OBJECT => {'on_error': 'skip'}
);

CREATE OR REPLACE PROCEDURE FORECAST_SUBSCRIBERS(SEGMENT STRING, HORIZON_QUARTERS NUMBER, PNT_UPLIFT_PCT FLOAT)
RETURNS VARIANT
LANGUAGE SQL
COMMENT = 'Projects StratoSignal billable subscribers (thousands) per segment for N future quarters with Snowflake ML FORECAST trained on reported Q1 2024-Q3 2026 data. Optional PNT_UPLIFT_PCT applies an illustrative scenario uplift (e.g. rising GNSS jamming driving PNT/IoT adoption).'
AS
$$
DECLARE
  seg STRING DEFAULT COALESCE(NULLIF(TRIM(:SEGMENT), ''), 'Total billable');
  h NUMBER DEFAULT LEAST(GREATEST(COALESCE(:HORIZON_QUARTERS, 5), 1), 12);
  uplift FLOAT DEFAULT COALESCE(:PNT_UPLIFT_PCT, 0);
  method STRING DEFAULT 'Snowflake ML FORECAST (SUBS_FORECAST_MODEL)';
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
CALL FORECAST_SUBSCRIBERS('Commercial IoT', 5, 0);
CALL FORECAST_SUBSCRIBERS('iot', 5, 10);
