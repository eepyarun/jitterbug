#!/usr/bin/env bash
# Copy the qcc-built binaries to the running QNX 8.0 QEMU guest over scp.
#   bash scripts/qnx/deploy.sh
# The guest must be booted (cd $QNX_SDP_DIR/images/qemu/qemu && mkqnximage --run).
# Guest IP: QNX_TARGET_IP, else `mkqnximage --getip`. Login: qnxuser by default (root ssh is refused on the quickstart
# image); files are staged in the login home and installed into /data/jitterbug with sudo. TARGET_SSH_USER=root for images that allow root.
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"
for f in jitterbug-probe jitterbug-echo jitterbug-stress; do
  [ -f "$BUILD_DIR/$f" ] || die "$BUILD_DIR/$f missing: run bash scripts/qnx/build.sh first"
done
# refuse to deploy host (Linux) binaries by accident
for f in jitterbug-probe jitterbug-echo jitterbug-stress; do
  if readelf -l "$BUILD_DIR/$f" 2>/dev/null | grep -q 'ld-linux'; then die "$BUILD_DIR/$f is a Linux binary, not a QNX build"; fi
done
check_ssh
log "connected: $(tssh 'uname -a')"
STAGE="/data/home/$TARGET_SSH_USER"
[ "$TARGET_SSH_USER" = root ] && STAGE="/tmp"
tssh "slay -f jitterbug-probe jitterbug-echo jitterbug-stress >/dev/null 2>&1; true" || true
troot "slay -f jitterbug-probe jitterbug-echo jitterbug-stress >/dev/null 2>&1; true"
tscp "$BUILD_DIR/jitterbug-probe" "$BUILD_DIR/jitterbug-echo" "$BUILD_DIR/jitterbug-stress" "$TARGET_SSH_USER@$QNX_TARGET_IP:$STAGE/" || die "scp to $STAGE failed"
troot "mkdir -p $REMOTE_DIR && cp $STAGE/jitterbug-probe $STAGE/jitterbug-echo $STAGE/jitterbug-stress $REMOTE_DIR/ && chmod 755 $REMOTE_DIR/jitterbug-probe $REMOTE_DIR/jitterbug-echo $REMOTE_DIR/jitterbug-stress" || die "cannot install into $REMOTE_DIR on the guest"
tssh "ls -l $REMOTE_DIR"
log "deployed to $TARGET_SSH_USER@$QNX_TARGET_IP:$REMOTE_DIR"
