/* /dev/jitterbug resource manager (SPEC "Should"): `cat /dev/jitterbug` prints one JSON line with the live counters:
 * {"running":true,"run":"...","samples":{"wake":n,"rtt":n},"last_us":{"wake":x,"rtt":y},"max_us":{"wake":x,"rtt":y},"dropped":n}
 * Runs in its own thread with the classic dispatch_create / resmgr_attach / iofunc_* framework. */
#ifdef __QNX__
/* sys/iofunc.h must come before sys/dispatch.h (pulled in by common.h) so RESMGR_OCB_T is iofunc_ocb_t, not void */
#include <sys/iofunc.h>
#include <sys/resmgr.h>     /* resmgr_attach, resmgr_context_t, _RESMGR_* (documented include order) */
#include <sys/dispatch.h>
#include <sys/stat.h>
#endif
#include "probe.h"

#ifdef __QNX__

static resmgr_connect_funcs_t g_connect_funcs;
static resmgr_io_funcs_t g_io_funcs;
static iofunc_attr_t g_attr;
static char g_snap[512];

static size_t make_snapshot(void) {
    rtj_state_t *st = &g_st;
    int n = snprintf(g_snap, sizeof(g_snap),
        "{\"running\":%s,\"run\":\"%s\",\"samples\":{\"wake\":%llu,\"rtt\":%llu},\"last_us\":{\"wake\":%.1f,\"rtt\":%.1f},"
        "\"max_us\":{\"wake\":%.1f,\"rtt\":%.1f},\"dropped\":%llu}\n",
        atomic_load(&st->running) ? "true" : "false", st->cfg.run,
        (unsigned long long)atomic_load(&st->n_wake), (unsigned long long)atomic_load(&st->n_rtt),
        atomic_load(&st->last_wake) / 1000.0, atomic_load(&st->last_rtt) / 1000.0,
        atomic_load(&st->max_wake) / 1000.0, atomic_load(&st->max_rtt) / 1000.0,
        (unsigned long long)(atomic_load(&st->wake.dropped) + atomic_load(&st->rtt.dropped)));
    return n < 0 ? 0 : (size_t)n;
}

static int io_read(resmgr_context_t *ctp, io_read_t *msg, iofunc_ocb_t *ocb) {
    int status;
    if ((status = iofunc_read_verify(ctp, msg, ocb, NULL)) != EOK) return status;
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) return ENOSYS;
    size_t len = make_snapshot();                     /* fresh counters on every read */
    off_t off = ocb->offset;
    size_t nbytes = 0;
    if (off >= 0 && (size_t)off < len) {
        nbytes = len - (size_t)off;
        if (msg->i.nbytes > 0 && nbytes > (size_t)msg->i.nbytes) nbytes = (size_t)msg->i.nbytes;
    }
    _IO_SET_READ_NBYTES(ctp, nbytes);
    if (nbytes > 0) {
        SETIOV(ctp->iov, g_snap + off, nbytes);
        ocb->offset += nbytes;
        ocb->attr->flags |= IOFUNC_ATTR_ATIME;
        return _RESMGR_NPARTS(1);
    }
    return _RESMGR_NPARTS(0);
}

static void *resmgr_main(void *arg) {
    dispatch_t *dpp = (dispatch_t *)arg;
    resmgr_context_t *ctp = resmgr_context_alloc(dpp);
    if (!ctp) return NULL;
    for (;;) {
        if ((ctp = resmgr_block(ctp)) == NULL) break;
        resmgr_handler(ctp);
    }
    return NULL;
}

int rtj_resmgr_start(const char *path) {
    dispatch_t *dpp = dispatch_create();
    resmgr_attr_t rattr;
    pthread_t tid;
    if (!dpp) return -1;
    memset(&rattr, 0, sizeof(rattr));
    rattr.nparts_max = 1;
    rattr.msg_max_size = 2048;
    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &g_connect_funcs, _RESMGR_IO_NFUNCS, &g_io_funcs);
    g_io_funcs.read = io_read;
    iofunc_attr_init(&g_attr, S_IFNAM | 0444, NULL, NULL);
    if (resmgr_attach(dpp, &rattr, path, _FTYPE_ANY, 0, &g_connect_funcs, &g_io_funcs, &g_attr) == -1) {
        fprintf(stderr, "jitterbug-probe: resmgr_attach(%s) failed: %s\n", path, strerror(errno));
        return -1;
    }
    if (pthread_create(&tid, NULL, resmgr_main, dpp) != 0) return -1;
    pthread_detach(tid);
    return 0;
}
#else
int rtj_resmgr_start(const char *path) { (void)path; return -1; }   /* host shim build: no resource managers */
#endif
