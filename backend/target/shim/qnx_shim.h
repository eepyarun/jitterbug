/* HOST SHIM (Linux/macOS) - NOT QNX. Lets the on-target sources compile with gcc/clang so the wire protocol, command parser,
 * rings and reporter can be exercised against the host collector. Message passing is faked (MsgSend copies tx to rx in
 * process), resource managers are unavailable, ThreadCtl is a no-op. Never use host-shim numbers as QNX measurements:
 * the probe reports os "<sysname> (simulated: host shim build, not QNX)" so the collector labels the target "simulated". */
#ifndef RTJ_QNX_SHIM_H
#define RTJ_QNX_SHIM_H
#include <errno.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>

#ifndef EOK
#define EOK 0
#endif
#define _IO_CONNECT        0x100
#define _IO_MAX            0x1FF
#define _NTO_TCTL_RUNMASK  4
#define _PULSE_CODE_UNBLOCK     (-32)
#define _PULSE_CODE_DISCONNECT  (-33)

typedef long rcvid_t;
struct _pulse { uint16_t type; uint16_t subtype; int8_t code; uint8_t zero[3]; union { int sival_int; void *sival_ptr; } value; int scoid; };
struct _msg_info { uint32_t nd, srcnd; pid_t pid; int32_t tid, chid, scoid, coid; int16_t priority, flags; size_t msglen, srcmsglen, dstmsglen; };
typedef struct _name_attach { void *dpp; int chid; int mntid; int zero[2]; } name_attach_t;

static inline int ThreadCtl(int cmd, void *data) { (void)cmd; (void)data; return 0; }
static inline int name_open(const char *name, int flags) { (void)name; (void)flags; return 1000; }
static inline int name_close(int coid) { (void)coid; return 0; }
static inline long MsgSend(int coid, const void *smsg, size_t sbytes, void *rmsg, size_t rbytes) {
    (void)coid; memcpy(rmsg, smsg, sbytes < rbytes ? sbytes : rbytes); return 0;
}
static name_attach_t rtj_shim_attach;
static inline name_attach_t *name_attach(void *dpp, const char *path, unsigned flags) { (void)dpp; (void)path; (void)flags; rtj_shim_attach.chid = 1; return &rtj_shim_attach; }
static inline int name_detach(name_attach_t *a, unsigned flags) { (void)a; (void)flags; return 0; }
/* host echo has no clients: block until a signal arrives */
static inline rcvid_t MsgReceive(int chid, void *msg, size_t bytes, struct _msg_info *info) {
    (void)chid; (void)msg; (void)bytes; (void)info; pause(); errno = EINTR; return -1;
}
static inline int MsgReply(rcvid_t rcvid, long status, const void *msg, size_t bytes) { (void)rcvid; (void)status; (void)msg; (void)bytes; return 0; }
static inline int MsgError(rcvid_t rcvid, int err) { (void)rcvid; (void)err; return 0; }
static inline int ConnectDetach(int coid) { (void)coid; return 0; }
#endif
