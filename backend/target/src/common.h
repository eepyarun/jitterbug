/* Jitterbug on-target code for QNX 8.0 (SDP 8.0, qcc -Vgcc_ntox86_64).
 * Shared definitions for jitterbug-probe, jitterbug-echo and jitterbug-stress.
 * Builds natively on QNX; on Linux/macOS a small shim (../shim/qnx_shim.h) allows a host build for protocol testing only. */
#ifndef RTJ_COMMON_H
#define RTJ_COMMON_H

#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
/* QNX headers hide POSIX/QNX extensions unless a feature-test macro asks for them. _QNX_SOURCE enables all of them
 * (clock_nanosleep, mlockall, QNX message passing types). Harmless on Linux. */
#ifndef _QNX_SOURCE
#define _QNX_SOURCE 1
#endif
#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#ifndef EOK
#define EOK 0            /* QNX <errno.h> defines EOK; keep a fallback for any toolchain that does not */
#endif

#ifdef __QNX__
#include <sys/neutrino.h>   /* MsgSend, MsgReceive, MsgReply, ThreadCtl, ConnectDetach */
#include <sys/iofunc.h>     /* name_attach()/name_open() are documented with <sys/iofunc.h> before <sys/dispatch.h> */
#include <sys/dispatch.h>   /* name_attach, name_open, dispatch_create */
#include <sys/iomsg.h>      /* _IO_MAX, _IO_CONNECT */
#include <sys/syspage.h>    /* SYSPAGE_ENTRY(qtime)->cycles_per_sec, _syspage_ptr->num_cpu */
#define RTJ_HOST_SHIM 0
#else
#include "../shim/qnx_shim.h"
#define RTJ_HOST_SHIM 1
#endif

#define RTJ_PROBE_VERSION   "0.1.0"
#define RTJ_PROTO           1
#define RTJ_DEFAULT_PORT    7700
#define RTJ_ECHO_NAME       "jitterbug_echo"      /* /dev/name/local/jitterbug_echo */
#define RTJ_MSG_TYPE        (_IO_MAX + 0x42)     /* user message types must be above the system range 0.._IO_MAX */
#define RTJ_MAX_PAYLOAD     4096
#define RTJ_RING_ORDER      21                   /* 2^21 samples per metric = whole 120 s run at 100 us */
#define RTJ_REPORTER_PRIO   11                   /* above the default load priority 10 (SPEC 5.1) */

/* Header at the start of every echo message; payload_bytes (>= 8) includes it. */
typedef struct {
    uint16_t type;      /* RTJ_MSG_TYPE */
    uint16_t subtype;   /* 0 */
    uint32_t seq;
} rtj_msg_hdr_t;

static inline uint64_t rtj_now_ns(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}

static inline struct timespec rtj_ts(uint64_t ns) {
    struct timespec ts;
    ts.tv_sec = (time_t)(ns / 1000000000ull);
    ts.tv_nsec = (long)(ns % 1000000000ull);
    return ts;
}

/* policy name <-> constant */
#include <sched.h>
static inline int rtj_policy_from_name(const char *s) {
    if (!s) return -1;
    if (!strcmp(s, "SCHED_FIFO") || !strcmp(s, "FIFO")) return SCHED_FIFO;
    if (!strcmp(s, "SCHED_RR") || !strcmp(s, "RR")) return SCHED_RR;
    if (!strcmp(s, "SCHED_OTHER") || !strcmp(s, "OTHER")) return SCHED_OTHER;
    return -1;
}
static inline const char *rtj_policy_name(int p) {
    return p == SCHED_FIFO ? "SCHED_FIFO" : p == SCHED_RR ? "SCHED_RR" : "SCHED_OTHER";
}

static inline int rtj_num_cpus(void) {
#ifdef __QNX__
    return _syspage_ptr->num_cpu;
#else
    long n = sysconf(_SC_NPROCESSORS_ONLN);
    return n > 0 ? (int)n : 1;
#endif
}

#endif
