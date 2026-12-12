#!/usr/bin/env bash
# One-time host prep for WSL2 Ubuntu 22.04 (or native Ubuntu): packages, kvm group, ssh key, QEMU bridge.
# Needs sudo. Safe to re-run. Based on the QSTI QEMU getting-started guide and the third-party qnx-porter notes (UNVERIFIED by us).
source "$(dirname "$0")/_env.sh"
log "installing host packages (qemu, bridge tools, dnsmasq, ssh, build tools)"
sudo apt-get update -y
sudo apt-get install -y qemu-system-x86 qemu-utils bridge-utils dnsmasq-base net-tools iproute2 openssh-client make gcc nodejs npm || true
if [ -e /dev/kvm ]; then
  sudo usermod -aG kvm "$USER" || true
  log "/dev/kvm present: KVM acceleration available (log out/in of WSL for the kvm group to apply)"
else
  log "WARNING: /dev/kvm missing; QEMU falls back to TCG and latency numbers will be much noisier (enable nested virtualization)"
fi
[ -f "$SSH_KEY" ] || { log "creating ssh key $SSH_KEY"; ssh-keygen -t ed25519 -N '' -f "$SSH_KEY"; }
if [ -f "$QNX_SDP_DIR/qnxsdp-env.sh" ]; then
  source_sdp
  NETSH="$(ls "$QNX_SDP_DIR"/host/common/mkqnximage/qemu/net.sh 2>/dev/null || true)"
  if [ -n "$NETSH" ]; then log "creating br0 bridge with $NETSH (sudo)"; sudo "$NETSH" || log "net.sh failed: create br0 manually (see BUILD_QNX.md)"
  else log "QNX qemu/net.sh not found under the SDP; create the br0 bridge manually (see BUILD_QNX.md)"; fi
else
  log "QNX SDP not installed yet at $QNX_SDP_DIR: install it with QNX Software Center, then re-run this script"
fi
log "done"
