#!/usr/bin/env bash
# Shared helpers for scripts/qnx/*.sh. Sourced, not run.
# Settings (environment wins over the repo .env):
#   QNX_SDP_DIR      SDP 8.0 install (default: $HOME/qnx800, then /root/qnx800)
#   QNX_IMAGE_DIR    mkqnximage runtime folder of the booted image (default: first of
#                    $QNX_SDP_DIR/images/qemu/qemu, $QNX_SDP_DIR/images/qemu, ~/qnx-jitterbug-vm that has local/ or output/)
#   QNX_TARGET_IP    guest IP (default: `mkqnximage --getip` in QNX_IMAGE_DIR, then $QNX_TARGET_IP from .env)
#   TARGET_SSH_USER  default qnxuser: the QNX quickstart QEMU image refuses root ssh (empty root authorized_keys),
#                    while qnxuser (image default password "qnxuser") can log in and has passwordless sudo.
#                    Commands that need root on the guest run through sudo. Set TARGET_SSH_USER=root for images that allow it.
#   QNX_SSH_KEY      private key to try (default ~/.ssh/id_ed25519 if it exists)
#   QNX_SSH_PASSWORD if set and sshpass is installed, use password login non-interactively
#   TARGET_PORT      probe port, default 7700
#   QNX_REMOTE_DIR   deploy dir on the guest, default /data/jitterbug (/data is the writable data partition)
#   ARCH             x86_64 (default) or aarch64le
set -euo pipefail
QNX_SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$QNX_SCRIPTS/../.." && pwd)"
TARGET_SRC="$REPO_ROOT/backend/target"

QNX_TARGET_IP_FROM_ENV="${QNX_TARGET_IP:+1}"
_preset_keys="QNX_SDP_DIR QNX_IMAGE_DIR QNX_TARGET_IP TARGET_SSH_USER QNX_SSH_KEY QNX_SSH_PASSWORD TARGET_PORT QNX_REMOTE_DIR ARCH"
declare -A _preset=()
for k in $_preset_keys; do [ -n "${!k:-}" ] && _preset[$k]="${!k}"; done
if [ -f "$REPO_ROOT/.env" ]; then
  while IFS='=' read -r k v; do
    [[ "$k" =~ ^[A-Z_][A-Z0-9_]*$ ]] || continue
    case " $_preset_keys " in *" $k "*) ;; *) continue;; esac
    [ -n "${_preset[$k]:-}" ] && continue
    v="${v%$'
'}"; v="${v%\"}"; v="${v#\"}"
    _preset[$k]="$v"
  done < "$REPO_ROOT/.env"
fi
for k in $_preset_keys; do [ -n "${_preset[$k]:-}" ] && export "$k=${_preset[$k]}"; done

if [ -z "${QNX_SDP_DIR:-}" ]; then
  for d in "$HOME/qnx800" /root/qnx800; do [ -f "$d/qnxsdp-env.sh" ] && { QNX_SDP_DIR="$d"; break; }; done
  QNX_SDP_DIR="${QNX_SDP_DIR:-$HOME/qnx800}"
fi
QNX_SDP_DIR="${QNX_SDP_DIR/#\~/$HOME}"
TARGET_SSH_USER="${TARGET_SSH_USER:-qnxuser}"
TARGET_PORT="${TARGET_PORT:-7700}"
ARCH="${ARCH:-x86_64}"
REMOTE_DIR="${QNX_REMOTE_DIR:-/data/jitterbug}"
BUILD_DIR="$TARGET_SRC/build/$ARCH"
STATE_DIR="$TARGET_SRC/build/state"
mkdir -p "$STATE_DIR"

log()  { printf '[qnx] %s\n' "$*"; }
warn() { printf '[qnx] WARNING: %s\n' "$*" >&2; }
die()  { printf '[qnx] ERROR: %s\n' "$*" >&2; exit 1; }

source_sdp() {
  if command -v qcc >/dev/null 2>&1 && [ -n "${QNX_HOST:-}" ]; then return 0; fi
  [ -f "$QNX_SDP_DIR/qnxsdp-env.sh" ] || die "QNX SDP 8.0 not found at $QNX_SDP_DIR (set QNX_SDP_DIR to the SDP install directory, or source qnxsdp-env.sh first)"
  # shellcheck disable=SC1091
  set +u; source "$QNX_SDP_DIR/qnxsdp-env.sh" >/dev/null; set -u
}

find_image_dir() {
  if [ -n "${QNX_IMAGE_DIR:-}" ]; then echo "$QNX_IMAGE_DIR"; return; fi
  for d in "$QNX_SDP_DIR/images/qemu/qemu" "$QNX_SDP_DIR/images/qemu" "$HOME/qnx-jitterbug-vm"; do
    if [ -d "$d/local" ] || [ -d "$d/output" ]; then echo "$d"; return; fi
  done
  echo "$QNX_SDP_DIR/images/qemu/qemu"
}

# Resolve the guest IP once and cache it in QNX_TARGET_IP.
resolve_ip() {
  # An explicit QNX_TARGET_IP in the environment wins. The value in .env (172.31.1.11, for the separate
  # mkqnximage VM of backend/target/scripts) is only a fallback if `mkqnximage --getip` gives nothing.
  if [ -n "$QNX_TARGET_IP_FROM_ENV" ] && [ "${QNX_TARGET_IP:-}" != auto ]; then return 0; fi
  local img ip=""
  img="$(find_image_dir)"
  if command -v mkqnximage >/dev/null 2>&1 || [ -f "$QNX_SDP_DIR/qnxsdp-env.sh" ]; then
    source_sdp || true
    if command -v mkqnximage >/dev/null 2>&1 && [ -d "$img" ]; then
      ip="$(cd "$img" && timeout 60 mkqnximage --getip 2>/dev/null | tr -d '[:space:]' || true)"
    fi
  fi
  if [ -z "$ip" ] && [ -n "${QNX_TARGET_IP:-}" ] && [ "$QNX_TARGET_IP" != auto ]; then
    log "mkqnximage --getip gave nothing; using QNX_TARGET_IP=$QNX_TARGET_IP from .env"; return 0
  fi
  [ -n "$ip" ] || die "could not determine the guest IP (mkqnximage --getip in $img). Run 'ifconfig' on the QNX console and pass QNX_TARGET_IP=<ip>"
  QNX_TARGET_IP="$ip"
  log "guest IP from mkqnximage --getip: $QNX_TARGET_IP"
}

SSH_BASE=(-o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=8)
setup_ssh() {
  SSH_CMD=(ssh "${SSH_BASE[@]}")
  SCP_CMD=(scp "${SSH_BASE[@]}")
  local key="${QNX_SSH_KEY:-$HOME/.ssh/id_ed25519}"
  if [ -f "$key" ]; then SSH_CMD+=(-i "$key"); SCP_CMD+=(-i "$key"); fi
  if [ -n "${QNX_SSH_PASSWORD:-}" ] && command -v sshpass >/dev/null 2>&1; then
    SSH_CMD=(sshpass -p "$QNX_SSH_PASSWORD" "${SSH_CMD[@]}")
    SCP_CMD=(sshpass -p "$QNX_SSH_PASSWORD" "${SCP_CMD[@]}")
  elif [ ! -t 0 ]; then
    # non-interactive: do not hang on a password prompt
    SSH_CMD+=(-o BatchMode=yes); SCP_CMD+=(-o BatchMode=yes)
  fi
}
setup_ssh
tssh() { "${SSH_CMD[@]}" "$TARGET_SSH_USER@$QNX_TARGET_IP" "$@"; }
# Run a command as root on the guest: directly when logged in as root, otherwise through passwordless sudo.
troot() {
  if [ "$TARGET_SSH_USER" = root ]; then tssh "$@"; else
    local q; printf -v q '%q' "$*"
    tssh "sudo sh -c $q"
  fi
}
tscp() { "${SCP_CMD[@]}" "$@"; }

check_ssh() {
  resolve_ip
  if tssh true 2>/dev/null; then return 0; fi
  cat >&2 <<MSG
[qnx] ERROR: cannot ssh to $TARGET_SSH_USER@$QNX_TARGET_IP.
  - Is the guest running? (mkqnximage --run in the image folder; 'mkqnximage --getip' prints its IP)
  - Default login is qnxuser (the quickstart image's default account; root ssh is refused on that image).
    If ssh asks for a password, run this script from a terminal so it can prompt, or install sshpass and set
    QNX_SSH_PASSWORD. For images that allow root ssh, set TARGET_SSH_USER=root.
  - If sshd is not running on the image, deploy by hand from the QNX console is not possible over the network;
    check the console for sshd errors.
MSG
  exit 1
}
