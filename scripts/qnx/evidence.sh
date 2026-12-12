#!/usr/bin/env bash
# Capture proof that Jitterbug builds for and runs on QNX 8.0 into docs/evidence/.
#   bash scripts/qnx/evidence.sh
# Writes: build-info.txt (host toolchain + `file`/`readelf` of the binaries), uname-a.txt, pidin.txt,
#         probe-log.txt, jitterbug-dev.txt, hello.txt, target-files.txt, captured-at.txt
# Run after build.sh, deploy.sh and run.sh. Nothing here is generated from the simulator.
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"
# Committed evidence must not contain the host install path: record only the SDP directory name.
EV="${EVIDENCE_DIR:-$REPO_ROOT/docs/evidence}"
mkdir -p "$EV"
check_ssh

{
  echo "# Build host and toolchain"
  echo "captured: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "build host: $(uname -srmo)"
  echo "SDP dir: $(basename "$QNX_SDP_DIR") (QNX_SDP_DIR)"
  ( source_sdp; echo "qcc -V:"; qcc -V 2>&1 ) || true
  echo
  echo "# Binaries (expect ELF 64-bit, QNX interpreter /usr/lib/ldqnx-64.so.2)"
  for b in "$BUILD_DIR"/jitterbug-*; do
    [ -f "$b" ] || continue
    file "$b"
    readelf -h "$b" 2>/dev/null | grep -E 'Class|Machine|Type' | sed 's/^ */    /' || true
    readelf -l "$b" 2>/dev/null | grep -i interpreter | sed 's/^ */    /' || true
    sha256sum "$b" | sed 's/^/    sha256 /'
  done
} > "$EV/build-info.txt" 2>&1

tssh "uname -a" > "$EV/uname-a.txt"
{
  echo "# pidin (all processes)"
  troot "pidin" || true
  echo
  echo "# pidin filtered to jitterbug"
  troot "pidin | grep jitterbug" || echo "(no jitterbug process running: start it with scripts/qnx/run.sh, or capture during a run)"
} > "$EV/pidin.txt" 2>&1
tssh "cat /tmp/jitterbug-probe.log" > "$EV/probe-log.txt" 2>&1 || echo "(no /tmp/jitterbug-probe.log)" > "$EV/probe-log.txt"
tssh "cat /dev/jitterbug" > "$EV/jitterbug-dev.txt" 2>&1 || echo "(/dev/jitterbug not available)" > "$EV/jitterbug-dev.txt"
tssh "ls -l $REMOTE_DIR; echo; ls -l /dev/jitterbug 2>&1; echo; use $REMOTE_DIR/jitterbug-probe 2>&1 | head -20" > "$EV/target-files.txt" 2>&1 || true

# hello line straight from the probe (shows os "QNX Neutrino" when it is the real target)
H=""
if command -v python3 >/dev/null 2>&1; then
  H="$(python3 - "$QNX_TARGET_IP" "$TARGET_PORT" <<'PY' 2>/dev/null || true
import socket, sys
s = socket.create_connection((sys.argv[1], int(sys.argv[2])), timeout=3)
s.settimeout(3)
print(s.recv(4096).decode(errors="replace").splitlines()[0])
PY
)"
fi
printf '%s\n' "${H:-(probe not reachable from this host on $QNX_TARGET_IP:$TARGET_PORT)}" > "$EV/hello.txt"
date -u +%Y-%m-%dT%H:%M:%SZ > "$EV/captured-at.txt"
log "evidence written to $EV"
ls -l "$EV"
