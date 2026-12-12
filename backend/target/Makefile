# Jitterbug on-target build (QNX SDP 8.0).
#   QNX 8.0 x86_64 (default):  source <sdp>/qnxsdp-env.sh && make        -> build/x86_64/jitterbug-{probe,echo,stress}
#                              (same as: make -C backend/target, or make -C target from the repo root)
#   other arch:                make ARCH=aarch64le                        (UNTESTED; cut from MVP)
#   host shim (Linux):         make host                                  -> build/host/... (protocol testing only, NOT QNX)
# Override the compiler with QCC=/path/to/qcc, extra flags with EXTRA_CFLAGS / EXTRA_LDFLAGS.
ARCH    ?= x86_64
QCC     ?= qcc
OUT     := build/$(ARCH)
SRC     := src
CSTD    := -std=gnu11
WARN    := -Wall -Wextra
OPT     := -O2
DEFS    := -D_QNX_SOURCE

ifeq ($(ARCH),x86_64)
QCC_TARGET := -Vgcc_ntox86_64
else ifeq ($(ARCH),aarch64le)
QCC_TARGET := -Vgcc_ntoaarch64le
else
$(error unsupported ARCH=$(ARCH); use x86_64 or aarch64le)
endif

CC_QNX  := $(QCC) $(QCC_TARGET)
COMMON  := $(SRC)/common.h $(SRC)/ring.h $(SRC)/wire.h $(SRC)/probe.h
BINS    := $(OUT)/jitterbug-probe $(OUT)/jitterbug-echo $(OUT)/jitterbug-stress

.PHONY: all host clean check-env info
all: check-env $(BINS)

check-env:
	@command -v $(QCC) >/dev/null 2>&1 || { echo "qcc not found: source the QNX SDP 8.0 environment first (source \$$QNX_SDP_DIR/qnxsdp-env.sh)"; exit 1; }
	@if [ -z "$${QNX_TARGET:-}" ]; then echo "warning: QNX_TARGET is not set; qnxsdp-env.sh was probably not sourced"; fi

$(OUT):
	mkdir -p $@

# probe: sockets live in libsocket on QNX (not libc), so -lsocket; message passing, resmgr, pthread are in libc.
$(OUT)/jitterbug-probe: $(SRC)/probe.c $(SRC)/measure.c $(SRC)/wire.c $(SRC)/resmgr.c $(COMMON) | $(OUT)
	$(CC_QNX) $(CSTD) $(WARN) $(OPT) $(DEFS) $(EXTRA_CFLAGS) -o $@ $(SRC)/probe.c $(SRC)/measure.c $(SRC)/wire.c $(SRC)/resmgr.c -lsocket $(EXTRA_LDFLAGS)

$(OUT)/jitterbug-echo: $(SRC)/echo.c $(SRC)/common.h | $(OUT)
	$(CC_QNX) $(CSTD) $(WARN) $(OPT) $(DEFS) $(EXTRA_CFLAGS) -o $@ $(SRC)/echo.c $(EXTRA_LDFLAGS)

$(OUT)/jitterbug-stress: $(SRC)/stress.c $(SRC)/common.h | $(OUT)
	$(CC_QNX) $(CSTD) $(WARN) $(OPT) $(DEFS) $(EXTRA_CFLAGS) -o $@ $(SRC)/stress.c $(EXTRA_LDFLAGS)

info: all
	@file $(BINS) 2>/dev/null || ls -l $(BINS)

# ---- host shim build (gcc/clang). Not QNX. Used by the backend smoke test to exercise the C wire protocol.
HOSTCC  ?= cc
HOSTOUT := build/host
host: $(HOSTOUT)/jitterbug-probe $(HOSTOUT)/jitterbug-echo $(HOSTOUT)/jitterbug-stress
$(HOSTOUT):
	mkdir -p $@
$(HOSTOUT)/jitterbug-probe: $(SRC)/probe.c $(SRC)/measure.c $(SRC)/wire.c $(SRC)/resmgr.c $(COMMON) shim/qnx_shim.h | $(HOSTOUT)
	$(HOSTCC) $(CSTD) $(WARN) $(OPT) -pthread -o $@ $(SRC)/probe.c $(SRC)/measure.c $(SRC)/wire.c $(SRC)/resmgr.c
$(HOSTOUT)/jitterbug-echo: $(SRC)/echo.c $(SRC)/common.h shim/qnx_shim.h | $(HOSTOUT)
	$(HOSTCC) $(CSTD) $(WARN) $(OPT) -o $@ $(SRC)/echo.c
$(HOSTOUT)/jitterbug-stress: $(SRC)/stress.c $(SRC)/common.h shim/qnx_shim.h | $(HOSTOUT)
	$(HOSTCC) $(CSTD) $(WARN) $(OPT) -pthread -o $@ $(SRC)/stress.c

clean:
	rm -rf build
