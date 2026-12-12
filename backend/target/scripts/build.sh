#!/usr/bin/env bash
# npm run target:build -> qcc build of jitterbug-probe/-echo/-stress into backend/target/build/$ARCH/
# Use `HOST_SHIM=1` to build the Linux host-shim binaries instead (protocol testing only, not QNX).
source "$(dirname "$0")/_env.sh"
cd "$TARGET_DIR"
if [ "${HOST_SHIM:-0}" = "1" ]; then
  mkdir -p build/host
  F=(-std=gnu11 -Wall -Wextra -Wno-unused-parameter -O2 -pthread)
  cc "${F[@]}" -o build/host/jitterbug-probe src/probe.c src/measure.c src/wire.c src/resmgr.c
  cc "${F[@]}" -o build/host/jitterbug-echo src/echo.c
  cc "${F[@]}" -o build/host/jitterbug-stress src/stress.c
  log "host-shim binaries in $TARGET_DIR/build/host (NOT QNX)"; exit 0
fi
source_sdp
command -v qcc >/dev/null || die "qcc not on PATH after sourcing $QNX_SDP_DIR/qnxsdp-env.sh"
if command -v make >/dev/null; then
  make ARCH="$ARCH"
else
  case "$ARCH" in x86_64) V=gcc_ntox86_64;; aarch64le) V=gcc_ntoaarch64le;; *) die "unsupported ARCH $ARCH";; esac
  mkdir -p "build/$ARCH"
  F=(-std=gnu11 -Wall -Wextra -Wno-unused-parameter -O2)
  qcc -V$V "${F[@]}" -o "build/$ARCH/jitterbug-probe" src/probe.c src/measure.c src/wire.c src/resmgr.c -lsocket
  qcc -V$V "${F[@]}" -o "build/$ARCH/jitterbug-echo" src/echo.c
  qcc -V$V "${F[@]}" -o "build/$ARCH/jitterbug-stress" src/stress.c
fi
file "build/$ARCH"/jitterbug-* 2>/dev/null || ls -l "build/$ARCH"
log "built for QNX 8.0 $ARCH with $(qcc -V 2>&1 | head -1 || echo qcc)"
