#!/bin/bash
# Stop this checkout's StratoSignal Viz dev server. Leaves everything else alone.
PROJ="$(cd "$(dirname "$0")" && pwd)"
PORT="${STRATOSIGNAL_VIZ_PORT:-5274}"

stopped=0
for pid in $(lsof -ti tcp:"$PORT" -sTCP:LISTEN 2>/dev/null); do
  cwd="$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')"
  if [ "$cwd" = "$PROJ" ]; then
    kill "$pid" 2>/dev/null && stopped=$((stopped + 1))
  else
    echo "port $PORT: pid $pid is not StratoSignal Viz ($cwd) - leaving it alone"
  fi
done
rm -f "$PROJ/.run/vite.pid"
# Wait for our listener to exit so an immediate start.sh doesn't find the port busy.
if [ "$stopped" -gt 0 ]; then
  for _ in $(seq 1 20); do
    busy=0
    for pid in $(lsof -ti tcp:"$PORT" -sTCP:LISTEN 2>/dev/null); do
      cwd="$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')"
      [ "$cwd" = "$PROJ" ] && busy=1
    done
    [ "$busy" -eq 0 ] && break
    sleep 0.25
  done
fi
echo "Stopped $stopped StratoSignal Viz process(es)."
