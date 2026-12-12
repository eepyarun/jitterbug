#!/usr/bin/env bash
# Syntax-check the QNX-only code paths with host gcc against stub QNX headers, then build the Linux host shim.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$HERE/../../backend/target"
CC_HOST="${CC_HOST:-gcc}"
FLAGS=(-std=gnu11 -Wall -Wextra -Wshadow -O2)
fail=0
echo "== QNX-branch syntax check (-D__QNX__, stub headers in tools/qnx-syntax-check/include) with $($CC_HOST --version | head -1)"
for f in probe measure wire resmgr echo stress; do
  if "$CC_HOST" -fsyntax-only -D__QNX__ -I "$HERE/include" "${FLAGS[@]}" "$SRC/src/$f.c"; then echo "   ok   src/$f.c"; else echo "   FAIL src/$f.c"; fail=1; fi
done
echo "== Linux host-shim build (protocol testing only, not QNX)"
OUT="$(mktemp -d)"
HF=(-std=gnu11 -Wall -Wextra -O2 -pthread)
"$CC_HOST" "${HF[@]}" -o "$OUT/jitterbug-probe" "$SRC/src/probe.c" "$SRC/src/measure.c" "$SRC/src/wire.c" "$SRC/src/resmgr.c" && echo "   ok   jitterbug-probe" || fail=1
"$CC_HOST" "${HF[@]}" -o "$OUT/jitterbug-echo" "$SRC/src/echo.c" && echo "   ok   jitterbug-echo" || fail=1
"$CC_HOST" "${HF[@]}" -o "$OUT/jitterbug-stress" "$SRC/src/stress.c" && echo "   ok   jitterbug-stress" || fail=1
rm -rf "$OUT"
[ "$fail" = 0 ] && echo "syntax check passed (this is not a qcc build)" || { echo "syntax check FAILED"; exit 1; }
