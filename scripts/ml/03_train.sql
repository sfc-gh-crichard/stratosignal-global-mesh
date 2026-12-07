-- Scenario ML: train, evaluate, register and export the four scenario models - all inside Snowflake.
-- Run after 02_training_data.sql:  CALL STRATOSIGNAL_MESH.ML.TRAIN_SCENARIO_MODELS();
-- Then: node scripts/ml/04_export.mjs (pull the tree JSON into public/data/ml) and node scripts/ml/05_parity.mjs.
--
-- Each model is an XGBoost model trained on an 80/20 split, logged to the Snowflake Model Registry as V1 (warehouse
-- inference: MODEL(...)!PREDICT_PROBA / !PREDICT, plus SHAP explain), with holdout metrics on the version. Its trees
-- are also written to @ML_STAGE as JSON so the browser can score every slider move instantly (src/ml/gbdt.ts).
-- Re-running replaces the four models.
USE ROLE ACCOUNTADMIN;
USE WAREHOUSE STRATOSIGNAL_MESH_WH;
USE SCHEMA STRATOSIGNAL_MESH.ML;

CREATE OR REPLACE PROCEDURE STRATOSIGNAL_MESH.ML.TRAIN_SCENARIO_MODELS()
RETURNS VARIANT
LANGUAGE PYTHON
RUNTIME_VERSION = '3.11'
PACKAGES = ('snowflake-snowpark-python', 'snowflake-ml-python', 'xgboost', 'scikit-learn', 'pandas', 'numpy')
HANDLER = 'run'
COMMENT = 'Trains + registers LAUNCH_SCRUB_RISK, HURRICANE_TOWER_OUTAGE, HURRICANE_RESTORE_HOURS, QUAKE_TOWER_OUTAGE and exports trees to @ML_STAGE'
EXECUTE AS CALLER
AS
$$
import io
import json
import numpy as np
import xgboost as xgb
from sklearn.model_selection import train_test_split
from sklearn.metrics import roc_auc_score, log_loss, accuracy_score, mean_absolute_error, r2_score
from snowflake.ml.registry import Registry

SPECS = [
    dict(name='LAUNCH_SCRUB_RISK', key='launch', table='LAUNCH_ATTEMPTS', target='SCRUB', kind='clf',
         features=['SITE_IDX', 'TEMP_F', 'HUMIDITY_PCT', 'WIND_MPH', 'GUST_MPH', 'UPPER_WIND_KT', 'PRECIP_PCT', 'CLOUD_LOW_PCT'],
         params=dict(n_estimators=140, max_depth=4, learning_rate=0.12),
         comment='P(scrub) from launch-site weather. Trained on SIMULATED attempts (weather rules + noise).'),
    dict(name='HURRICANE_TOWER_OUTAGE', key='hurricane', table='HURRICANE_TOWER_OUTCOMES', target='OFFLINE', kind='clf',
         features=['PEAK_WIND_MPH', 'HOURS_HURRICANE', 'HOURS_TROPICAL', 'CFLD_RISK', 'HRCN_RISK', 'RESILIENCE', 'TOWER_LOG', 'BACKUP_HOURS'],
         params=dict(n_estimators=120, max_depth=4, learning_rate=0.15),
         comment='P(cell-tower cell offline) in a hurricane. Real FEMA NRI + OpenCelliD features, SIMULATED outcomes.'),
    dict(name='HURRICANE_RESTORE_HOURS', key='restore', table='HURRICANE_TOWER_OUTCOMES', target='RESTORE_HOURS', kind='reg', where='OFFLINE = 1',
         features=['PEAK_WIND_MPH', 'HOURS_HURRICANE', 'HOURS_TROPICAL', 'CFLD_RISK', 'HRCN_RISK', 'RESILIENCE', 'TOWER_LOG', 'BACKUP_HOURS'],
         params=dict(n_estimators=100, max_depth=4, learning_rate=0.15),
         comment='Hours to restore an offline cell after a hurricane. Real FEMA NRI + OpenCelliD features, SIMULATED outcomes.'),
    dict(name='QUAKE_TOWER_OUTAGE', key='quake', table='QUAKE_TOWER_OUTCOMES', target='OFFLINE', kind='clf',
         features=['MMI', 'MAGNITUDE', 'STRONG_AFTERSHOCKS', 'SOIL_AMP', 'ERQK_RISK', 'RESILIENCE', 'TOWER_LOG', 'BACKUP_HOURS'],
         params=dict(n_estimators=120, max_depth=4, learning_rate=0.15),
         comment='P(cell-tower cell offline) after an earthquake. Real FEMA NRI + OpenCelliD features, SIMULATED outcomes.'),
]


def base_score(booster):
    cfg = json.loads(booster.save_config())
    raw = cfg['learner']['learner_model_param']['base_score']
    return float(str(raw).strip('[]'))


def run(session):
    reg = Registry(session=session, database_name='STRATOSIGNAL_MESH', schema_name='ML')
    existing = set(reg.show_models()['name'].str.upper()) if len(reg.show_models()) else set()
    summary = []
    for s in SPECS:
        cols = ', '.join(s['features'] + [s['target']])
        where = f" WHERE {s['where']}" if s.get('where') else ''
        df = session.sql(f"SELECT {cols} FROM STRATOSIGNAL_MESH.ML.{s['table']}{where}").to_pandas()
        X = df[s['features']].astype('float64')
        y = df[s['target']].astype('float64' if s['kind'] == 'reg' else 'int64')
        Xtr, Xte, ytr, yte = train_test_split(X, y, test_size=0.2, random_state=7, stratify=y if s['kind'] == 'clf' else None)
        if s['kind'] == 'clf':
            model = xgb.XGBClassifier(objective='binary:logistic', subsample=0.9, colsample_bytree=1.0, random_state=7, tree_method='hist', **s['params'])
            model.fit(Xtr, ytr)
            p = model.predict_proba(Xte)[:, 1]
            metrics = dict(auc=round(float(roc_auc_score(yte, p)), 4), log_loss=round(float(log_loss(yte, p)), 4),
                           accuracy=round(float(accuracy_score(yte, (p >= 0.5).astype(int))), 4), positive_rate=round(float(y.mean()), 4))
        else:
            model = xgb.XGBRegressor(objective='reg:squarederror', subsample=0.9, random_state=7, tree_method='hist', **s['params'])
            model.fit(Xtr, ytr)
            p = model.predict(Xte)
            metrics = dict(mae_hours=round(float(mean_absolute_error(yte, p)), 2), r2=round(float(r2_score(yte, p)), 4), mean_hours=round(float(y.mean()), 1))
        metrics.update(train_rows=int(len(Xtr)), test_rows=int(len(Xte)))

        if s['name'] in existing:
            reg.delete_model(s['name'])
        mv = reg.log_model(model, model_name=s['name'], version_name='V1', sample_input_data=Xtr.head(100),
                           conda_dependencies=['xgboost'], target_platforms=['WAREHOUSE'], metrics=metrics, comment=s['comment'])

        booster = model.get_booster()
        gain = booster.get_score(importance_type='gain')
        tot = sum(gain.values()) or 1.0
        export = dict(
            key=s['key'], model=f"STRATOSIGNAL_MESH.ML.{s['name']}", version='V1', kind=s['kind'], features=s['features'],
            base_score=base_score(booster), trees=[json.loads(t) for t in booster.get_dump(dump_format='json')],
            importance={f: round(gain.get(f, 0.0) / tot, 4) for f in s['features']},
            medians={f: float(X[f].median()) for f in s['features']},
            metrics=metrics, comment=s['comment'], trained_on=f"STRATOSIGNAL_MESH.ML.{s['table']}",
        )
        session.file.put_stream(io.BytesIO(json.dumps(export, separators=(',', ':')).encode('utf-8')),
                                f"@STRATOSIGNAL_MESH.ML.ML_STAGE/{s['key']}.json", auto_compress=False, overwrite=True)
        summary.append(dict(model=s['name'], version=mv.version_name, trees=len(export['trees']), **metrics))
    return summary
$$;

CALL STRATOSIGNAL_MESH.ML.TRAIN_SCENARIO_MODELS();

-- Live scoring from the app (server/mlApi.mjs) runs as STRATOSIGNAL_MESH_APP (locally) / the app owner role (App Runtime).
GRANT USAGE ON ALL MODELS IN SCHEMA STRATOSIGNAL_MESH.ML TO ROLE STRATOSIGNAL_MESH_APP;
