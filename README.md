# Global Mesh — StratoSignal Constellation Intelligence

An interactive 3D demo app for a **fictional** low-Earth-orbit satellite operator, **StratoSignal**. It stitches real public orbital data and Snowflake Marketplace datasets together with simulated operations data and a Cortex Agent ("Ask Mesh") so you can tell a data story in one screen:

- live satellite positions propagated in the browser from public orbital elements (CelesTrak + SGP4)
- 3,168 spot beams, crosslinks, gateways and a component-level satellite digital twin
- GPS jamming hot spots, Strait of Hormuz AIS spoofing, terrestrial-coverage whitespace and US hazard risk, all computed from Marketplace data
- launch telemetry, conjunction screening and scenario ML models trained in Snowflake and scored in the browser
- an executive dashboard and an **Ask Mesh** Cortex Agent (semantic views + Cortex Search + a forecast tool) with Dashboard Studio

> **StratoSignal, Apogee Launch, AeroTrace and every customer, partner and financial figure in this repo are fictional.** Financial results are synthetic demo data and do not describe any real company.

## Screenshots

![Launchpad](public/screenshots/launchpad.png)
![Constellation Live](public/screenshots/constellation.png)
![Beam Intelligence](public/screenshots/beams.png)
![Executive Command](public/screenshots/exec.png)

## Run it locally (no Snowflake needed)

Every visual tab runs from the static data in `public/data`. Only the Ask Mesh chat needs a Snowflake account.

```bash
npm install
bash ./start.sh        # Vite dev server on http://127.0.0.1:5274
bash ./stop.sh
```

## Setup in one prompt (Snowflake backend + hosted app)

Open this folder in [Cortex Code](https://docs.snowflake.com/en/user-guide/cortex-code/cortex-code) and paste:

```text
Set up the StratoSignal Global Mesh backend in my Snowflake account, then deploy the app.
1. Run scripts/mesh/01_foundation.sql as ACCOUNTADMIN.
2. Mount the five free Marketplace listings named at the top of scripts/extract-marketplace.sql
   (and Overture Maps Divisions as OVERTURE_DIVISIONS), asking me before accepting any listing terms.
3. PUT scripts/mesh/build/whitespace_cells.ndjson and hormuz_types.ndjson to
   @STRATOSIGNAL_MESH.MKT.APP_DATA_STAGE, then run 02_core.sql, 03_mkt.sql, 03b_mkt_fix.sql,
   03c_mkt_polish.sql, 04_synth.sql, 05_docs.sql, 06_forecast.sql and 06b_forecast_cache.sql in order.
4. Deploy the semantic views and the ASK_MESH agent from cortex_project/, then run 07_access_cowork.sql.
5. Optional: run the scenario ML pipeline in scripts/ml (01 -> 02 -> 03, then 04_export.mjs and 05_parity.mjs).
6. Deploy the app to Snowflake App Runtime with `snow app deploy` (app.yml is the full v2 manifest).
Report every object you created.
```

Use `snow sql -c <your connection>` for each script if you run the steps by hand.

## Extend it with Cortex Code

- "Add a tab that shows the ground-station visibility windows for the next 24 hours."
- "Add a verified query to STRATOSIGNAL_BUSINESS_SV for ARPU by segment and re-run the agent eval."
- "Let Dashboard Studio export a board as a PDF."
- "Swap the synthetic financials in scripts/mesh/research/financials.json for your own numbers and regenerate 02_core.sql."

## Reference

**Stack:** React 19, Vite, TypeScript, three.js / react-three-fiber, deck.gl, ECharts, satellite.js. `server/prod.mjs` serves the build using only Node built-ins. `server/meshApi.mjs` proxies Ask Mesh to the Cortex Agent REST API.

**Prerequisites**
- Node 22+
- For the backend: a Snowflake account with ACCOUNTADMIN (or equivalent rights to create a database, warehouse and roles, accept Marketplace terms, and create Cortex Search services, agents and ML models), Cortex AI functions available in your region, and Snowflake CLI (`snow`).
- For hosting: Snowflake App Runtime enabled, with the database, schema, query warehouse and build external access integration named in `app.yml` (edit them to match your account).

**Local Ask Mesh:** copy `.env.example` to `.env.local` and fill in your account host, a programmatic access token for a user that has the `STRATOSIGNAL_MESH_APP` role, and the object names. `.env.local` is gitignored.

**Data classes:** every figure is labelled. REPORTED means StratoSignal's fictional quarterly results, MARKETPLACE means real third-party Marketplace data, SYNTHETIC means generated customers, documents and outcomes, and SIMULATED means physics or rule-based simulation.

**Data:** orbital elements come from CelesTrak (public). Marketplace extracts come from Wingbits, OpenCelliD (CC BY-SA 4.0), Lloyd's List Intelligence, Ambee and FEMA NRI via kipi.ai. Re-extract with `scripts/extract-marketplace.sql`, then run `node scripts/build-data.mjs`.

**Verify a change:** `npx tsc -b && npm run build`.

## Disclaimer

**Disclaimer:** This app is provided as a sample resource for your convenience.
It is not officially supported by Snowflake and is provided "as is," without
warranty or liability. Please review the code and validate it for your use case
before deploying in a production environment.
