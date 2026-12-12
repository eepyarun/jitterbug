/* Measurement thread: periodic wake-up latency (clock_nanosleep TIMER_ABSTIME) + native MsgSend round trip to jitterbug-echo.
 * Hot loop: no I/O, no malloc, no printf. Samples go to preallocated lock-free rings. */
#include "probe.h"
#include <sys/mman.h>

static void fail_ready(rtj_state_t *st, const char *code, const char *fmt, const char *what, int err) {
    pthread_mutex_lock(&st->lock);
    snprintf(st->err_code, sizeof(st->err_code), "%s", code);
    snprintf(st->err_msg, sizeof(st->err_msg), fmt, what, err, strerror(err));
    st->ready = -1;
    pthread_cond_broadcast(&st->cond);
    pthread_mutex_unlock(&st->lock);
}

static void update_max(_Atomic uint32_t *m, uint32_t v) {
    uint32_t cur = atomic_load_explicit(m, memory_order_relaxed);
    while (v > cur && !atomic_compare_exchange_weak_explicit(m, &cur, v, memory_order_relaxed, memory_order_relaxed)) {}
}

static void *measure_main(void *arg) {
    rtj_state_t *st = (rtj_state_t *)arg;
    const rtj_config_t *c = &st->cfg;
    struct sched_param sp;
    int rc, coid = -1;
    static char tx[RTJ_MAX_PAYLOAD], rx[RTJ_MAX_PAYLOAD];   /* static: no stack growth / page faults in the loop */

    /* 1. scheduling: policy + priority for THIS thread */
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = c->priority;
    if ((rc = pthread_setschedparam(pthread_self(), c->policy, &sp)) != 0) {
#ifndef __QNX__
        /* host shim only: RTJ_SHIM_ALLOW_NONRT=1 keeps going at default priority so the protocol can be tested unprivileged */
        if (getenv("RTJ_SHIM_ALLOW_NONRT")) goto sched_done;
#endif
        fail_ready(st, "E_SCHED", "pthread_setschedparam(%s) failed: errno=%d (%s); run the probe as root", rtj_policy_name(c->policy), rc);
        return NULL;
    }
#ifndef __QNX__
sched_done:
#endif
    /* 2. CPU affinity (QNX runmask) */
    if (c->has_runmask) {
        /* QNX 8.0: the runmask is a uint64_t passed by value, cast to void *; it must match a cluster
         * (predefined: all CPUs, or one single CPU), otherwise the call fails with EINVAL. */
        uint64_t runmask = (uint64_t)c->runmask;
        if (ThreadCtl(_NTO_TCTL_RUNMASK, (void *)(uintptr_t)runmask) == -1) {
            fail_ready(st, "E_SCHED", "ThreadCtl(_NTO_TCTL_RUNMASK) failed for %s: errno=%d (%s)", "runmask", errno);
            return NULL;
        }
    }
    /* 3. lock memory */
    if (c->mlock && mlockall(MCL_CURRENT | MCL_FUTURE) == -1) {
        fail_ready(st, "E_SCHED", "%s failed: errno=%d (%s); needs root / PROCMGR_AID_MEM_LOCK", "mlockall(MCL_CURRENT|MCL_FUTURE)", errno);
        return NULL;
    }
    /* 4. connect to the echo server (native message passing) */
    if (c->m_rtt) {
        for (int i = 0; i < 200 && coid == -1; i++) {          /* up to ~2 s while jitterbug-echo starts */
            coid = name_open(RTJ_ECHO_NAME, 0);
            if (coid == -1) { struct timespec d = { 0, 10 * 1000 * 1000 }; nanosleep(&d, NULL); }
        }
        if (coid == -1) {
            fail_ready(st, "E_SPAWN", "name_open(\"%s\") failed: errno=%d (%s); is jitterbug-echo running?", RTJ_ECHO_NAME, errno);
            return NULL;
        }
    }
    /* 5. pre-fault buffers and the stack, then fix t0 */
    memset(tx, 0xA5, sizeof(tx));
    memset(rx, 0, sizeof(rx));
    { volatile char stackpad[16 * 1024]; memset((char *)stackpad, 0, sizeof(stackpad)); }
    rtj_msg_hdr_t *hdr = (rtj_msg_hdr_t *)tx;
    hdr->type = RTJ_MSG_TYPE;
    hdr->subtype = 0;
    const size_t len = c->payload_bytes < sizeof(rtj_msg_hdr_t) ? sizeof(rtj_msg_hdr_t) : c->payload_bytes;
    const uint64_t period = (uint64_t)c->period_us * 1000ull;
    const uint64_t total = ((uint64_t)c->duration_s * 1000000ull) / c->period_us;

    pthread_mutex_lock(&st->lock);
    st->t0_ns = rtj_now_ns();
    st->ready = 1;
    pthread_cond_broadcast(&st->cond);
    pthread_mutex_unlock(&st->lock);

    uint64_t deadline = st->t0_ns + period;
    for (uint64_t k = 0; k < total; k++) {
        if (atomic_load_explicit(&st->stop, memory_order_relaxed)) break;
        struct timespec ts = rtj_ts(deadline);
        while (clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, NULL) == EINTR) {}
        uint64_t now = rtj_now_ns();
        uint64_t wake = now > deadline ? now - deadline : 0;   /* late deadlines are recorded, never skipped */
        if (c->m_wake) {
            rtj_ring_push(&st->wake, wake);
            uint32_t w = wake > UINT32_MAX ? UINT32_MAX : (uint32_t)wake;
            atomic_store_explicit(&st->last_wake, w, memory_order_relaxed);
            update_max(&st->max_wake, w);
            atomic_fetch_add_explicit(&st->n_wake, 1, memory_order_relaxed);
        }
        if (c->m_rtt) {
            hdr->seq = (uint32_t)k;
            uint64_t t1 = rtj_now_ns();
            long r = MsgSend(coid, tx, len, rx, len);
            uint64_t t2 = rtj_now_ns();
            if (r == -1) {
                snprintf(st->err_code, sizeof(st->err_code), "E_INTERNAL");
                snprintf(st->err_msg, sizeof(st->err_msg), "MsgSend to jitterbug-echo failed at sample %llu: errno=%d (%s)",
                         (unsigned long long)k, errno, strerror(errno));
                atomic_store(&st->meas_failed, 1);
                break;
            }
            uint64_t rtt = t2 - t1;
            rtj_ring_push(&st->rtt, rtt);
            uint32_t v = rtt > UINT32_MAX ? UINT32_MAX : (uint32_t)rtt;
            atomic_store_explicit(&st->last_rtt, v, memory_order_relaxed);
            update_max(&st->max_rtt, v);
            atomic_fetch_add_explicit(&st->n_rtt, 1, memory_order_relaxed);
        }
        deadline += period;
    }
    st->end_ns = rtj_now_ns();
    if (coid != -1) name_close(coid);
    if (c->mlock) munlockall();
    atomic_store(&st->meas_done, 1);
    return NULL;
}

int rtj_measure_start(rtj_state_t *st) {
    pthread_attr_t attr;
    pthread_attr_init(&attr);
    pthread_attr_setstacksize(&attr, 256 * 1024);
    st->ready = 0;
    if (pthread_create(&st->meas_thr, &attr, measure_main, st) != 0) {
        snprintf(st->err_code, sizeof(st->err_code), "E_INTERNAL");
        snprintf(st->err_msg, sizeof(st->err_msg), "pthread_create(measure) failed: %s", strerror(errno));
        pthread_attr_destroy(&attr);
        return -1;
    }
    pthread_attr_destroy(&attr);
    pthread_mutex_lock(&st->lock);
    while (st->ready == 0) pthread_cond_wait(&st->cond, &st->lock);
    int ok = st->ready == 1;
    pthread_mutex_unlock(&st->lock);
    if (!ok) { pthread_join(st->meas_thr, NULL); return -1; }
    return 0;
}
