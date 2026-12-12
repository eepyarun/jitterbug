#!/usr/bin/env bash
# npm run target:down -> stop the probe and QEMU.
source "$(dirname "$0")/_env.sh"
tssh "slay -f jitterbug-probe jitterbug-echo jitterbug-stress >/dev/null 2>&1; shutdown >/dev/null 2>&1 &" 2>/dev/null || true
sleep 2
if [ -f "$STATE_DIR/qemu.pid" ]; then kill "$(cat "$STATE_DIR/qemu.pid")" 2>/dev/null || true; rm -f "$STATE_DIR/qemu.pid"; fi
pkill -f "qemu-system-x86_64.*$(basename "$VM_DIR")" 2>/dev/null || true
log "target stopped"
