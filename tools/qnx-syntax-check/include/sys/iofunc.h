#ifndef STUB_IOFUNC_H
#define STUB_IOFUNC_H
#include <sys/types.h>
#include <sys/iomsg.h>
#include <sys/stat.h>
#ifndef S_IFNAM
#define S_IFNAM 0x5000   /* QNX special named file */
#endif
typedef struct _iofunc_attr { uint32_t flags; mode_t mode; } iofunc_attr_t;
typedef struct _iofunc_ocb { off_t offset; iofunc_attr_t *attr; } iofunc_ocb_t;
#define IOFUNC_ATTR_ATIME 0x0001
void iofunc_attr_init(iofunc_attr_t *attr, mode_t mode, iofunc_attr_t *dattr, void *cred);
int iofunc_read_verify(void *ctp, io_read_t *msg, iofunc_ocb_t *ocb, int *nonblock);
#endif
