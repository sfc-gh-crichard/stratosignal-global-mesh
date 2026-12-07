#!/bin/bash
# Start StratoSignal Viz (Global Mesh) locally: Vite dev server on :5274.
# Safe to run repeatedly - restarts this checkout's server and leaves everything else alone.
#
# Env switches:
#   STRATOSIGNAL_VIZ_NO_BROWSER=1   don't open the browser when ready
#   STRATOSIGNAL_VIZ_PORT=5274      override the port
set -u

PROJ="$(cd "$(dirname "$0")" && pwd)"
RUN="$PROJ/.run"
LOG="$RUN/start.log"
PORT="${STRATOSIGNAL_VIZ_PORT:-5274}"
mkdir -p "$RUN"

if [ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt 500000 ]; then
  tail -c 200000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi
echo "==== $(date '+%Y-%m-%d %H:%M:%S') start.sh (port $PORT)" >> "$LOG"

# Launched from Finder the PATH is minimal; add Homebrew for Apple Silicon and Intel.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

if ! command -v node >/dev/null 2>&1; then
  echo "node not found - install Node 22+ (brew install node)" | tee -a "$LOG"
  exit 1
fi

cd "$PROJ" || exit 1
if [ ! -d node_modules ]; then
  echo "Installing dependencies..." | tee -a "$LOG"
  npm install >> "$LOG" 2>&1 || { echo "npm install failed - see $LOG"; exit 1; }
fi

# Stop a previous run of this checkout (never touches other apps on the port).
"bash" "$PROJ/stop.sh" >/dev/null 2>&1

if lsof -ti tcp:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port $PORT is in use by another app - set STRATOSIGNAL_VIZ_PORT to a free port." | tee -a "$LOG"
  exit 1
fi

nohup npx vite --port "$PORT" --strictPort >> "$LOG" 2>&1 &
echo $! > "$RUN/vite.pid"

for _ in $(seq 1 40); do
  if curl -s -o /dev/null "http://127.0.0.1:$PORT/"; then
    echo "StratoSignal Viz is up: http://127.0.0.1:$PORT" | tee -a "$LOG"
    if [ -z "${STRATOSIGNAL_VIZ_NO_BROWSER:-}" ]; then open "http://127.0.0.1:$PORT" >/dev/null 2>&1; fi
    exit 0
  fi
  sleep 0.5
done
echo "Server did not come up within 20s - see $LOG" | tee -a "$LOG"
exit 1
