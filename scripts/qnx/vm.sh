#!/usr/bin/env bash
# One-script control of the QNX 8.0 QSTI guest in QEMU and the jitterbug-probe inside it (WSL2 Ubuntu / Linux host).
#
#   bash scripts/qnx/vm.sh up        # DHCP for the guest bridge, boot QEMU headless, build if needed, deploy, start the probe
#   bash scripts/qnx/vm.sh status    # VM, guest IP, ssh login, probe hello line
#   bash scripts/qnx/vm.sh down      # stop the probe and the QEMU guest (the DHCP helper keeps running)
#   bash scripts/qnx/vm.sh ssh       # interactive shell on the guest
#   bash scripts/qnx/vm.sh host      # start backend :4000 + dashboard :3000 against the guest (TARGET_HOST=<guest ip>)
#   bash scripts/qnx/vm.sh host-stop # stop that backend + dashboard
#
# Why this exists: the QNX quickstart QEMU image ships an EMPTY root authorized_keys file and root password login is
# refused, so root cannot ssh in. The image's qnxuser account (password "qnxuser") can, and has passwordless sudo,
# so deploy/start run as qnxuser + sudo. Guest DHCP also needs a dnsmasq on virbr0; libvirt's default network is
# left alone and a dnsmasq is started from libvirt's config if none is listening.
#
# Settings: QNX_SSH_PASSWORD (default qnxuser), TARGET_SSH_USER (default qnxuser), QNX_TARGET_IP (skip discovery),
#           QNX_IMAGE_DIR, QNX_SDP_DIR, TARGET_PORT (7700), QNX_REMOTE_DIR (/data/jitterbug).
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
SDP="${QNX_SDP_DIR:-}"
if [ -z "$SDP" ]; then for d in "$HOME/qnx800" /root/qnx800; do [ -f "$d/qnxsdp-env.sh" ] && { SDP="$d"; break; }; done; fi
IMG="${QNX_IMAGE_DIR:-$SDP/images/qemu/qemu}"
USER_="${TARGET_SSH_USER:-qnxuser}"
export SSHPASS="${QNX_SSH_PASSWORD:-qnxuser}"
PORT="${TARGET_PORT:-7700}"
RDIR="${QNX_REMOTE_DIR:-/data/jitterbug}"
BUILD="$REPO/backend/target/build/x86_64"
STATE="$REPO/backend/target/build/state"; mkdir -p "$STATE"
O=(-o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=8)

log()  { printf '[vm] %s\n' "$*"; }
die()  { printf '[vm] ERROR: %s\n' "$*" >&2; exit 1; }
sdp()  { set +u; source "$SDP/qnxsdp-env.sh" >/dev/null 2>&1; set -u; }

ensure_dhcp() {
  if ss -lunp 2>/dev/null | grep -q ':67 '; then log "DHCP server already listening"; return; fi
  [ -f /var/lib/libvirt/dnsmasq/default.conf ] || die "no dnsmasq config at /var/lib/libvirt/dnsmasq/default.conf"
  log "starting dnsmasq for the guest bridge (virbr0)"
  dnsmasq --conf-file=/var/lib/libvirt/dnsmasq/default.conf --dhcp-leasefile=/var/lib/libvirt/dnsmasq/jitterbug.leases \
    || die "dnsmasq failed to start"
}

qemu_running() { pgrep -x qemu-system-x86 >/dev/null 2>&1; }   # Linux comm is cut to 15 chars

guest_ip() {
  if [ -n "${QNX_TARGET_IP:-}" ] && [ "$QNX_TARGET_IP" != auto ]; then echo "$QNX_TARGET_IP"; return; fi
  local ip
  ip="$(cd "$IMG" 2>/dev/null && timeout 20 mkqnximage --getip 2>/dev/null | tr -d '[:space:]')"
  if ! [[ "$ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    ip="$(awk '$2 ~ /^52:54:/ {print $3}' /var/lib/libvirt/dnsmasq/jitterbug.leases 2>/dev/null | tail -1)"
  fi
  echo "$ip"
}

gssh() { local ip="$1"; shift; sshpass -e ssh "${O[@]}" "$USER_@$ip" "$@"; }
# run a command as root on the guest
groot() { local ip="$1"; shift; if [ "$USER_" = root ]; then gssh "$ip" "$@"; else gssh "$ip" "sudo sh -c $(printf '%q' "$*")"; fi; }

wait_ssh() {
  local ip=""
  for i in $(seq 1 60); do
    ip="$(guest_ip)"
    if [[ "$ip" =~ ^[0-9]+\. ]] && gssh "$ip" true 2>/dev/null; then echo "$ip"; return 0; fi
    sleep 3
  done
  return 1
}

hello() {
  python3 - "$1" "$PORT" <<'PY' 2>/dev/null
import socket, sys
s = socket.create_connection((sys.argv[1], int(sys.argv[2])), timeout=3)
s.settimeout(3)
print(s.recv(4096).decode(errors="replace").splitlines()[0])
PY
}

deploy_start() {
  local ip="$1"
  if [ ! -f "$BUILD/jitterbug-probe" ]; then log "building target binaries with qcc"; ( cd "$REPO" && bash scripts/qnx/build.sh ) || die "build failed"; fi
  local stage="/data/home/$USER_"
  sshpass -e scp "${O[@]}" "$BUILD/jitterbug-probe" "$BUILD/jitterbug-echo" "$BUILD/jitterbug-stress" "$USER_@$ip:$stage/" || die "scp failed"
  groot "$ip" "mkdir -p $RDIR && cp $stage/jitterbug-probe $stage/jitterbug-echo $stage/jitterbug-stress $RDIR/ && chmod 755 $RDIR/jitterbug-probe $RDIR/jitterbug-echo $RDIR/jitterbug-stress" || die "install on guest failed"
  groot "$ip" "slay -f jitterbug-probe jitterbug-echo jitterbug-stress >/dev/null 2>&1; true"
  # 'on -d' detaches the probe so the ssh session returns
  groot "$ip" "cd $RDIR && on -d ./jitterbug-probe --port $PORT --bindir $RDIR --io-dir /data -v </dev/null >/tmp/jitterbug-probe.log 2>&1"
  sleep 2
  local h; h="$(hello "$ip")"
  [ -n "$h" ] && log "probe hello from $ip:$PORT: $h" || die "probe not answering on $ip:$PORT (guest log: /tmp/jitterbug-probe.log)"
}

case "${1:-status}" in
up)
  sdp
  [ -d "$IMG" ] || die "image folder $IMG not found"
  ensure_dhcp
  if qemu_running; then log "QEMU already running"; else
    log "booting QNX guest headless (console log: $IMG/output/qemu.out)"
    tmux kill-session -t qnx 2>/dev/null
    tmux new-session -d -s qnx "cd '$IMG' && mkqnximage --run=-h > /root/qnx-run.log 2>&1; sleep 100000"
  fi
  ip="$(wait_ssh)" || die "guest did not become reachable over ssh"
  log "guest $ip: $(gssh "$ip" 'uname -a')"
  deploy_start "$ip"
  echo "$ip" > "$STATE/guest-ip"
  cat <<MSG

Collector + dashboard against the guest:
  bash scripts/qnx/vm.sh host          # or: TARGET_HOST=$ip npm run dev
  dashboard http://localhost:3000
Gate straight at the guest:
  npm run gate -- --target $ip:$PORT --preset tuned-fifo60 --workload cpu_stress
MSG
  ;;
status)
  sdp
  qemu_running && log "QEMU: running" || log "QEMU: stopped"
  ss -lunp 2>/dev/null | grep -q ':67 ' && log "DHCP: listening" || log "DHCP: not listening"
  ip="$(guest_ip)"; log "guest IP: ${ip:-unknown}"
  [ -n "$ip" ] || exit 0
  gssh "$ip" true 2>/dev/null && log "ssh as $USER_: ok ($(gssh "$ip" 'uname -sr'))" || log "ssh as $USER_: failed"
  h="$(hello "$ip")"; [ -n "$h" ] && log "probe: $h" || log "probe: not answering on $ip:$PORT"
  ;;
down)
  sdp
  ip="$(guest_ip)"
  if [ -n "$ip" ]; then groot "$ip" "slay -f jitterbug-probe jitterbug-echo jitterbug-stress >/dev/null 2>&1; true" && log "probe stopped"; fi
  if qemu_running; then ( cd "$IMG" && mkqnximage --stop >/dev/null 2>&1 ); sleep 2; fi
  qemu_running && log "QEMU still running" || log "QEMU stopped"
  tmux kill-session -t qnx 2>/dev/null || true
  ;;
ssh)
  sdp; ip="$(guest_ip)"; exec sshpass -e ssh "${O[@]}" "$USER_@$ip"
  ;;
host)
  ip="$(guest_ip)"; [ -n "$ip" ] || die "guest IP unknown"
  cd "$REPO"
  TARGET_HOST="$ip" TARGET_PORT="$PORT" USE_MOCK=false setsid nohup npm run dev > "$STATE/host-dev.log" 2>&1 < /dev/null &
  for i in $(seq 1 60); do curl -fsS http://localhost:4000/api/health >/dev/null 2>&1 && break; sleep 1; done
  curl -sS http://localhost:4000/api/health; echo
  log "dashboard http://localhost:3000 (log: $STATE/host-dev.log)"
  ;;
host-stop)
  # stop only the dev supervisor started from this repo (npm run dev = concurrently -k -n api,ui ...)
  pkill -f -x "node $REPO/node_modules/.bin/concurrently -k -n api,ui -c cyan,magenta npm run dev -w backend npm run dev -w frontend" 2>/dev/null || true
  sleep 1; log "backend/dashboard stop requested"
  ;;
*) die "usage: $0 [up|status|down|ssh|host|host-stop]";;
esac
