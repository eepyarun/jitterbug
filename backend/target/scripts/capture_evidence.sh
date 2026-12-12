#!/usr/bin/env bash
# npm run target:evidence -> writes backend/target/evidence/* from the REAL QNX target (SPEC section 13).
# Needs: target up (npm run target:up) and, for the run JSON, the collector live on $COLLECTOR_URL (default http://localhost:4000).
source "$(dirname "$0")/_env.sh"
EV="$TARGET_DIR/evidence"; mkdir -p "$EV"
COLLECTOR_URL="${COLLECTOR_URL:-http://localhost:4000}"
tssh true || die "target not reachable at $QNX_TARGET_IP"
tssh "uname -a" > "$EV/uname-a.txt"
tssh "pidin -f anpl 2>/dev/null || pidin" > "$EV/pidin.txt"
tssh "cat /tmp/jitterbug-probe.log" > "$EV/probe-log.txt" || true
tssh "cat /dev/jitterbug" > "$EV/jitterbug-dev.txt" 2>&1 || echo "/dev/jitterbug not available" > "$EV/jitterbug-dev.txt"
{ tssh "cat /etc/os-release 2>/dev/null; uname -r; pidin info 2>/dev/null | head -5"; ls -1 "$QNX_SDP_DIR" 2>/dev/null | head -20; } > "$EV/qsti-version.txt" || true
{ cd "$TARGET_DIR"; file build/"$ARCH"/jitterbug-* 2>/dev/null; } > "$EV/binaries.txt" || true
if curl -fsS "$COLLECTOR_URL/api/health" >/dev/null 2>&1; then
  for spec in "default:default-rr10" "tuned:tuned-fifo60"; do
    name="${spec%%:*}"; preset="${spec#*:}"
    log "running preset $preset on the collector ($COLLECTOR_URL)"
    ( cd "$BACKEND_DIR" && npx tsx src/cli/gate.ts --server "$COLLECTOR_URL" --preset "$preset" --duration-s 30 --out "$EV/qemu-run-$name.json" ) || true
  done
else
  log "collector not running at $COLLECTOR_URL: skipped qemu-run-*.json (start: TARGET_HOST=$QNX_TARGET_IP npm run dev)"
fi
date -u +%Y-%m-%dT%H:%M:%SZ > "$EV/captured-at.txt"
log "evidence written to $EV"; ls -l "$EV"
