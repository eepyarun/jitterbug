#!/usr/bin/env bash
# Start jitterbug-probe on the target as root (needs PROCMGR_AID_PRIORITY / MEM_LOCK / PUBLIC_CHANNEL; root has them).
source "$(dirname "$0")/_env.sh"
tssh "slay -f jitterbug-probe >/dev/null 2>&1; true"
tssh "cd $REMOTE_DIR && nohup ./jitterbug-probe --port $TARGET_PORT --bindir $REMOTE_DIR --io-dir /data -v > /tmp/jitterbug-probe.log 2>&1 < /dev/null &"
sleep 1
tssh "pidin -p jitterbug-probe 2>/dev/null | tail -n +2 | head -3" || true
if command -v nc >/dev/null && (echo PING | nc -w 2 "$QNX_TARGET_IP" "$TARGET_PORT" | grep -q '"type":"hello"'); then
  log "probe answering on $QNX_TARGET_IP:$TARGET_PORT"
else
  log "probe started; could not confirm via nc (check: npm run target:status)"
fi
