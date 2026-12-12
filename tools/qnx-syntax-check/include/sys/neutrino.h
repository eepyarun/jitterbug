#ifndef STUB_NEUTRINO_H
#define STUB_NEUTRINO_H
#include <stdint.h>
#include <stddef.h>
#include <sys/types.h>
typedef long rcvid_t;   /* QNX 8.0: 64-bit signed */
#define _NTO_TCTL_RUNMASK 4
#define _PULSE_CODE_UNBLOCK (-32)
#define _PULSE_CODE_DISCONNECT (-33)
struct _pulse { uint16_t type; uint16_t subtype; int8_t code; uint8_t zero[3]; union { int sival_int; void *sival_ptr; } value; int scoid; };
struct _msg_info { uint32_t nd, srcnd; pid_t pid; int32_t tid, chid, scoid, coid; int16_t priority, flags; size_t msglen, srcmsglen, dstmsglen; };
int ThreadCtl(int cmd, void *data);
long MsgSend(int coid, const void *smsg, size_t sbytes, void *rmsg, size_t rbytes);
rcvid_t MsgReceive(int chid, void *msg, size_t bytes, struct _msg_info *info);
int MsgReply(rcvid_t rcvid, long status, const void *msg, size_t bytes);
int MsgError(rcvid_t rcvid, int error);
int ConnectDetach(int coid);
#endif
