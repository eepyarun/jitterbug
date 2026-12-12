# Convenience wrapper: `make -C target` (from the repo root) builds the on-target QNX binaries,
# which live in backend/target (owned by the backend). Goals are forwarded: all, clean, host, info.
#   source <sdp>/qnxsdp-env.sh && make -C target            -> backend/target/build/x86_64/
REAL := ../backend/target

.PHONY: all host clean info check-env
all:
	$(MAKE) -C $(REAL) all

host clean info check-env:
	$(MAKE) -C $(REAL) $@
