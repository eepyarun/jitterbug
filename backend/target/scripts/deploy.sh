#!/usr/bin/env bash
# Copy the qcc-built binaries to the target ($REMOTE_DIR).
source "$(dirname "$0")/_env.sh"
B="$TARGET_DIR/build/$ARCH"
for f in jitterbug-probe jitterbug-echo jitterbug-stress; do [ -x "$B/$f" ] || die "$B/$f missing: run npm run target:build first"; done
tssh "mkdir -p $REMOTE_DIR"
tssh "slay -f jitterbug-probe jitterbug-echo jitterbug-stress >/dev/null 2>&1; true"
tscp "$B/jitterbug-probe" "$B/jitterbug-echo" "$B/jitterbug-stress" "$TARGET_SSH_USER@$QNX_TARGET_IP:$REMOTE_DIR/"
tssh "chmod 755 $REMOTE_DIR/jitterbug-*"
log "deployed to $QNX_TARGET_IP:$REMOTE_DIR"
