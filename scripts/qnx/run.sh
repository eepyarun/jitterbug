#!/usr/bin/env bash
# Start jitterbug-probe on the QNX guest (listens on TCP :7700) and show how the host collector reaches it.
#   bash scripts/qnx/run.sh            # (re)start the probe
#   bash scripts/qnx/run.sh status     # processes, /dev/jitterbug, hello line
#   bash scripts/qnx/run.sh stop       # stop probe, echo and stress
#   bash scripts/qnx/run.sh tunnel     # keep a local forward 127.0.0.1:7700 -> guest:7700 open (Ctrl+C to stop)
#
# Link direction: the probe LISTENS on 0.0.0.0:7700 and the host collector CONNECTS to TARGET_HOST:TARGET_PORT.
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"
cmd="${1:-start}"
check_ssh

hello() {
  # print the probe's hello line (first line it sends after accept)
  if command -v nc >/dev/null 2>&1; then
    (echo PING; sleep 1) | nc -w 3 "$1" "$2" 2>/dev/null | head -1 || true
  else
    python3 - "$1" "$2" <<'PY' 2>/dev/null || true
import socket, sys
s = socket.create_connection((sys.argv[1], int(sys.argv[2])), timeout=3)
s.sendall(b"PING\n")
s.settimeout(3)
print(s.recv(4096).decode(errors="replace").splitlines()[0])
PY
  fi
}

case "$cmd" in
start)
  troot "slay -f jitterbug-probe jitterbug-echo jitterbug-stress >/dev/null 2>&1; true"
  # 'on -d' detaches the probe so the ssh session returns even when started through sudo
  troot "cd $REMOTE_DIR && on -d ./jitterbug-probe --port $TARGET_PORT --bindir $REMOTE_DIR --io-dir /data -v </dev/null >/tmp/jitterbug-probe.log 2>&1"
  sleep 2
  troot "pidin -p jitterbug-probe 2>/dev/null || pidin | grep jitterbug" || warn "jitterbug-probe not listed by pidin; log follows" 
  tssh "cat /tmp/jitterbug-probe.log" || true
  H="$(hello "$QNX_TARGET_IP" "$TARGET_PORT")"
  if [ -n "$H" ]; then
    log "probe hello from $QNX_TARGET_IP:$TARGET_PORT: $H"
  else
    warn "no hello from $QNX_TARGET_IP:$TARGET_PORT (probe not reachable from this host; see networking notes below)"
  fi
  cat <<MSG

Connect the collector (it connects TO the probe):
  * collector inside WSL/Linux:   TARGET_HOST=$QNX_TARGET_IP npm run dev
  * collector on Windows, guest IP not reachable from Windows:
        bash scripts/qnx/run.sh tunnel      # in WSL, keeps 127.0.0.1:7700 forwarded to the guest
        then on Windows:  set TARGET_HOST=127.0.0.1 && npm run dev
  Dashboard: http://localhost:3000
MSG
  ;;
status)
  log "guest: $(tssh 'uname -a')"
  troot "pidin | grep -E 'jitterbug' || echo '(no jitterbug processes)'" || true
  tssh "cat /dev/jitterbug 2>/dev/null || echo '(/dev/jitterbug not present)'"
  tssh "cat /tmp/jitterbug-probe.log 2>/dev/null" || true
  H="$(hello "$QNX_TARGET_IP" "$TARGET_PORT")"; [ -n "$H" ] && log "hello: $H" || warn "probe not answering on $QNX_TARGET_IP:$TARGET_PORT"
  ;;
stop)
  troot "slay -f jitterbug-probe jitterbug-echo jitterbug-stress >/dev/null 2>&1; true"
  log "probe stopped"
  ;;
tunnel)
  log "forwarding 127.0.0.1:$TARGET_PORT -> $QNX_TARGET_IP:$TARGET_PORT (Ctrl+C to stop)"
  exec "${SSH_CMD[@]}" -o ExitOnForwardFailure=yes -N -L "127.0.0.1:$TARGET_PORT:$QNX_TARGET_IP:$TARGET_PORT" "$TARGET_SSH_USER@$QNX_TARGET_IP"
  ;;
*) die "usage: $0 [start|status|stop|tunnel]";;
esac
