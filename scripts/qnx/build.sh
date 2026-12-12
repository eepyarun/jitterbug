#!/usr/bin/env bash
# Build the on-target binaries with the QNX SDP 8.0 toolchain (run inside WSL2 Ubuntu / Linux).
#   bash scripts/qnx/build.sh              # x86_64 -> backend/target/build/x86_64/jitterbug-{probe,echo,stress}
#   ARCH=aarch64le bash scripts/qnx/build.sh
#   bash scripts/qnx/build.sh clean
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"
if [ "${1:-}" = clean ]; then make -C "$TARGET_SRC" clean; exit 0; fi
source_sdp
command -v qcc >/dev/null 2>&1 || die "qcc not on PATH after sourcing $QNX_SDP_DIR/qnxsdp-env.sh"
log "SDP: $QNX_SDP_DIR"
qcc -V 2>&1 | sed 's/^/[qnx]   /' || true
cd "$TARGET_SRC"
if command -v make >/dev/null 2>&1; then
  make ARCH="$ARCH"
else
  case "$ARCH" in x86_64) V=gcc_ntox86_64;; aarch64le) V=gcc_ntoaarch64le;; *) die "unsupported ARCH $ARCH";; esac
  mkdir -p "build/$ARCH"
  F=(-std=gnu11 -Wall -Wextra -O2 -D_QNX_SOURCE)
  qcc -V$V "${F[@]}" -o "build/$ARCH/jitterbug-probe" src/probe.c src/measure.c src/wire.c src/resmgr.c -lsocket
  qcc -V$V "${F[@]}" -o "build/$ARCH/jitterbug-echo" src/echo.c
  qcc -V$V "${F[@]}" -o "build/$ARCH/jitterbug-stress" src/stress.c
fi
echo
for b in "$BUILD_DIR"/jitterbug-*; do
  file "$b"
  readelf -l "$b" 2>/dev/null | grep -i 'interpreter' | sed 's/^ */  /' || true
done
log "built for QNX 8.0 $ARCH in $BUILD_DIR"
