/* jitterbug-echo: native QNX message-passing server for the round-trip measurement.
 * name_attach(NULL, "jitterbug_echo", 0) creates a channel registered at /dev/name/local/jitterbug_echo; each MsgReceive()
 * is answered with MsgReply() echoing the payload. Runs as its own process so the round trip is a genuine cross-process
 * message pass. The channel has no _NTO_CHF_FIXED_PRIORITY, so the receiving thread inherits the sender's priority while it
 * services the message (QNX priority inheritance) - a QNX feature this tool makes visible. */
#include "common.h"
#include <signal.h>

typedef union {
    uint16_t type;
    struct _pulse pulse;
    rtj_msg_hdr_t hdr;
    char raw[RTJ_MAX_PAYLOAD + 64];
} rtj_recv_buf_t;

static volatile sig_atomic_t g_quit = 0;
static void on_sig(int s) { (void)s; g_quit = 1; }

int main(int argc, char **argv) {
    (void)argc; (void)argv;
    static rtj_recv_buf_t msg;
    struct _msg_info info;
    name_attach_t *attach;

    signal(SIGTERM, on_sig);
    signal(SIGINT, on_sig);
    if ((attach = name_attach(NULL, RTJ_ECHO_NAME, 0)) == NULL) {
        fprintf(stderr, "jitterbug-echo: name_attach(%s) failed: %s\n", RTJ_ECHO_NAME, strerror(errno));
        return 1;
    }
    while (!g_quit) {
        rcvid_t rcvid = MsgReceive(attach->chid, &msg, sizeof(msg), &info);
        if (rcvid == -1) {
            if (errno == EINTR) continue;
            fprintf(stderr, "jitterbug-echo: MsgReceive failed: %s\n", strerror(errno));
            break;
        }
        if (rcvid == 0) {                               /* pulse */
            if (msg.pulse.code == _PULSE_CODE_DISCONNECT) ConnectDetach(msg.pulse.scoid);
            continue;                                   /* _PULSE_CODE_UNBLOCK etc.: nothing pending to undo */
        }
        if (msg.type == _IO_CONNECT) {                  /* older name_open() implementations send a connect message */
            MsgReply(rcvid, EOK, NULL, 0);
            continue;
        }
        if (msg.type <= _IO_MAX || msg.type != RTJ_MSG_TYPE) {   /* system or foreign message */
            MsgError(rcvid, ENOSYS);
            continue;
        }
        size_t n = (size_t)info.msglen;
        if (n > sizeof(msg)) n = sizeof(msg);
        MsgReply(rcvid, EOK, &msg, n);                   /* echo the payload back */
    }
    name_detach(attach, 0);
    return 0;
}
