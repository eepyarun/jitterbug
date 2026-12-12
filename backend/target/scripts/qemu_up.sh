#!/usr/bin/env bash
# npm run target:up -> create (first time) and boot the QNX 8.0 QSTI image in QEMU with mkqnximage, wait for ssh,
# deploy the binaries, start the probe on :$TARGET_PORT.  UNVERIFIED end to end until run on the real PC (see README.md).
source "$(dirname "$0")/_env.sh"
source_sdp
command -v mkqnximage >/dev/null || die "mkqnximage not found (install the SDP 8.0 + QSTI package com.qnx.qnx800.quickstart.qemu)"
mkdir -p "$VM_DIR"
cd "$VM_DIR"
if [ ! -f "$VM_DIR/.jitterbug-configured" ]; then
  log "first boot: configuring image in $VM_DIR (ip $QNX_TARGET_IP)"
  [ -f "$SSH_KEY.pub" ] || die "missing $SSH_KEY.pub (run target/scripts/setup_wsl.sh)"
  mkqnximage --noprompt --type=qemu --arch=x86_64 --ip="$QNX_TARGET_IP" --hostname=jitterbug-qnx \
    --ssh-ident="$SSH_KEY.pub" --ram=2G --cpu=4 ${MKQNXIMAGE_EXTRA:-}
  touch "$VM_DIR/.jitterbug-configured"
fi
if tssh true 2>/dev/null; then
  log "target already reachable at $QNX_TARGET_IP"
else
  log "booting QEMU (log: $STATE_DIR/qemu.log)"
  setsid nohup mkqnximage --run > "$STATE_DIR/qemu.log" 2>&1 < /dev/null &
  echo $! > "$STATE_DIR/qemu.pid"
  for i in $(seq 1 90); do
    if tssh true 2>/dev/null; then break; fi
    sleep 2
    [ "$i" = 90 ] && die "target did not answer ssh at $QNX_TARGET_IP within 180 s (see $STATE_DIR/qemu.log; mkqnximage --getip)"
  done
  log "ssh up"
fi
"$SCRIPT_DIR/deploy.sh"
"$SCRIPT_DIR/start_probe.sh"
log "target ready: run the collector with TARGET_HOST=$QNX_TARGET_IP npm run dev"
