# QNX 8.0 syntax check (host gcc, NOT a QNX build)

The on-target sources in `backend/target/src` compile their QNX-only branches (`#ifdef __QNX__`) only with the QNX SDP.
Until the SDP is installed, `./check.sh` compiles every source with the host `gcc`, `-D__QNX__`, and the **stub headers**
in `include/sys/` (`neutrino.h`, `dispatch.h`, `iofunc.h`, `resmgr.h`, `iomsg.h`, `syspage.h`).

The stubs declare the QNX 8.0 functions, types and macros used by the probe with the signatures from the QNX SDP 8.0
C Library Reference (for example `rcvid_t MsgReceive(...)`, 64-bit `rcvid_t`). They let gcc check syntax, types,
includes and warnings (`-Wall -Wextra`) in the QNX code paths, including `resmgr.c`, which the Linux host-shim build
leaves out.

They do **not** prove the real QNX headers match, and nothing is linked or run. Never use this folder in the QNX build:
the target Makefile does not reference it.

```bash
tools/qnx-syntax-check/check.sh     # QNX-branch syntax check + Linux host-shim build, both -Wall -Wextra
```
