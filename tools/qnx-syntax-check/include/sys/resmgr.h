#ifndef STUB_RESMGR_H
#define STUB_RESMGR_H
#include <sys/iofunc.h>
#include <sys/dispatch.h>
typedef struct _resmgr_context { iofunc_ocb_t *dummy; void *iov; } resmgr_context_t;
typedef struct { int nparts_max; size_t msg_max_size; } resmgr_attr_t;
typedef struct { int (*open)(void); } resmgr_connect_funcs_t;
typedef struct { int (*read)(resmgr_context_t *ctp, io_read_t *msg, iofunc_ocb_t *ocb); } resmgr_io_funcs_t;
#define _RESMGR_CONNECT_NFUNCS 4
#define _RESMGR_IO_NFUNCS 24
#define _FTYPE_ANY 0
#define _RESMGR_NPARTS(n) (-(n))
#define _IO_SET_READ_NBYTES(ctp, n) ((void)(n))
#define SETIOV(iov, addr, len) ((void)(addr), (void)(len))
enum _file_type { _FTYPE_DUMMY };
void iofunc_func_init(unsigned nconnect, resmgr_connect_funcs_t *c, unsigned nio, resmgr_io_funcs_t *io);
int resmgr_attach(dispatch_t *dpp, resmgr_attr_t *attr, const char *path, int file_type, unsigned flags, const resmgr_connect_funcs_t *cf, const resmgr_io_funcs_t *iof, iofunc_attr_t *handle);
resmgr_context_t *resmgr_context_alloc(dispatch_t *dpp);
resmgr_context_t *resmgr_block(resmgr_context_t *ctp);
int resmgr_handler(resmgr_context_t *ctp);
#endif
