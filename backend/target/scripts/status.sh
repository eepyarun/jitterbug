#!/usr/bin/env bash
# npm run target:status -> QEMU process, ssh reachability, probe processes, hello banner.
source "$(dirname "$0")/_env.sh"
if [ -f "$STATE_DIR/qemu.pid" ] && kill -0 "$(cat "$STATE_DIR/qemu.pid")" 2>/dev/null; then log "QEMU launcher running (pid $(cat "$STATE_DIR/qemu.pid"))"
elif pgrep -f qemu-system-x86_64 >/dev/null; then log "qemu-system-x86_64 running"
else log "QEMU not running"; fi
if tssh true 2>/dev/null; then
  log "ssh OK: $(tssh 'uname -a')"
  tssh "pidin -f an 2>/dev/null | grep -E 'jitterbug' || echo '(no jitterbug processes)'"
  tssh "cat /dev/jitterbug 2>/dev/null || true"
else
  log "ssh to $TARGET_SSH_USER@$QNX_TARGET_IP failed"
fi
if command -v nc >/dev/null; then
  HELLO="$( (echo PING; sleep 1) | nc -w 3 "$QNX_TARGET_IP" "$TARGET_PORT" 2>/dev/null | head -1 || true)"
  [ -n "$HELLO" ] && log "probe: $HELLO" || log "probe not answering on $QNX_TARGET_IP:$TARGET_PORT"
fi
