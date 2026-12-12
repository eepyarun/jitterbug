#!/usr/bin/env bash
# Shared settings for the target scripts. Sourced, not run. Values come from the repo .env (if present) then the environment.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKEND_DIR="$(cd "$TARGET_DIR/.." && pwd)"
REPO_ROOT="$(cd "$BACKEND_DIR/.." && pwd)"
for f in "$REPO_ROOT/.env" "$BACKEND_DIR/.env"; do
  if [ -f "$f" ]; then
    while IFS='=' read -r k v; do
      [[ "$k" =~ ^[A-Z_][A-Z0-9_]*$ ]] || continue
      [ -n "${!k:-}" ] && continue          # the real environment wins
      v="${v%$'\r'}"; v="${v%\"}"; v="${v#\"}"
      export "$k=$v"
    done < "$f"
  fi
done
QNX_SDP_DIR="${QNX_SDP_DIR:-$HOME/qnx800}"
QNX_SDP_DIR="${QNX_SDP_DIR/#\~/$HOME}"
QNX_TARGET_IP="${QNX_TARGET_IP:-172.31.1.11}"
TARGET_SSH_USER="${TARGET_SSH_USER:-root}"
TARGET_PORT="${TARGET_PORT:-7700}"
ARCH="${ARCH:-x86_64}"
VM_DIR="${QNX_VM_DIR:-$HOME/qnx-jitterbug-vm}"          # where mkqnximage builds/runs the QSTI image
SSH_KEY="${QNX_SSH_KEY:-$HOME/.ssh/id_ed25519}"
REMOTE_DIR="${QNX_REMOTE_DIR:-/data/jitterbug}"
STATE_DIR="$TARGET_DIR/build/state"
mkdir -p "$STATE_DIR"
SSH_OPTS=(-o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=5 -i "$SSH_KEY")
tssh() { ssh "${SSH_OPTS[@]}" "$TARGET_SSH_USER@$QNX_TARGET_IP" "$@"; }
tscp() { scp "${SSH_OPTS[@]}" "$@"; }
log() { printf '[jitterbug-target] %s\n' "$*"; }
die() { printf '[jitterbug-target] ERROR: %s\n' "$*" >&2; exit 1; }
source_sdp() {
  if command -v qcc >/dev/null 2>&1 && [ -n "${QNX_TARGET:-}" ]; then return 0; fi
  [ -f "$QNX_SDP_DIR/qnxsdp-env.sh" ] || die "QNX SDP 8.0 not found at $QNX_SDP_DIR (set QNX_SDP_DIR); see backend/target/BUILD_QNX.md"
  # shellcheck disable=SC1091
  set +u; source "$QNX_SDP_DIR/qnxsdp-env.sh" >/dev/null; set -u
}
