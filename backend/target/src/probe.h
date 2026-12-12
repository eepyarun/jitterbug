/* jitterbug-probe shared state between the control thread, measurement thread, reporter thread and /dev/jitterbug resmgr. */
#ifndef RTJ_PROBE_H
#define RTJ_PROBE_H
#include "common.h"
#include "ring.h"
#include <pthread.h>
#include <stdatomic.h>
#include <sys/types.h>

#define RTJ_MAX_STRESS 64

enum { RTJ_WL_IDLE = 0, RTJ_WL_CPU = 1, RTJ_WL_IO = 2 };

typedef struct {
    char run[48];
    int workload;
    int policy;
    int priority;
    int has_runmask;
    unsigned runmask;
    int mlock;
    unsigned period_us;
    unsigned payload_bytes;
    unsigned duration_s;
    unsigned stress_threads;   /* 0 = one per CPU */
    int stress_priority;
    int stress_policy;
    int m_wake, m_rtt;
} rtj_config_t;

typedef struct {
    rtj_config_t cfg;
    rtj_ring_t wake, rtt;
    _Atomic int stop;          /* STOP or client gone */
    _Atomic int meas_done;     /* measurement loop has exited */
    _Atomic int meas_failed;   /* measurement hit an error (err_code/err_msg set) */
    _Atomic int rep_finished;  /* reporter thread has exited */
    _Atomic int running;       /* a run is active (for /dev/jitterbug) */
    char err_code[16];
    char err_msg[256];
    uint64_t t0_ns;
    uint64_t end_ns;
    /* live counters for /dev/jitterbug */
    _Atomic uint64_t n_wake, n_rtt;
    _Atomic uint32_t last_wake, last_rtt, max_wake, max_rtt;
    /* ready handshake between control and measurement thread */
    pthread_mutex_t lock;
    pthread_cond_t cond;
    int ready;                 /* 1 = t0 set, -1 = failed before t0 */
    /* children */
    pid_t echo_pid;
    pid_t stress_pids[RTJ_MAX_STRESS];
    int n_stress;
    pthread_t meas_thr, rep_thr;
    int threads_started;
} rtj_state_t;

extern rtj_state_t g_st;

int rtj_measure_start(rtj_state_t *st);   /* creates the measurement thread, waits until t0 or failure; 0 = ok */
int rtj_resmgr_start(const char *path);   /* /dev/jitterbug; 0 = ok, -1 = not available */
#endif
