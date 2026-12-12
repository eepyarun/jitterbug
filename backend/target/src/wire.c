#include "wire.h"
#include <errno.h>
#include <pthread.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/socket.h>

static pthread_mutex_t g_wlock = PTHREAD_MUTEX_INITIALIZER;
static int g_fd = -1;

int rtj_parse_cmd(const char *line, rtj_cmd_t *cmd) {
    char buf[1024];
    char *save = NULL, *tok;
    memset(cmd, 0, sizeof(*cmd));
    strncpy(buf, line, sizeof(buf) - 1);
    buf[sizeof(buf) - 1] = 0;
    tok = strtok_r(buf, " \t\r\n", &save);
    if (!tok) return -1;
    strncpy(cmd->verb, tok, sizeof(cmd->verb) - 1);
    while ((tok = strtok_r(NULL, " \t\r\n", &save)) != NULL && cmd->nargs < RTJ_MAX_ARGS) {
        char *eq = strchr(tok, '=');
        if (!eq || eq == tok) continue;
        *eq = 0;
        strncpy(cmd->key[cmd->nargs], tok, sizeof(cmd->key[0]) - 1);
        strncpy(cmd->val[cmd->nargs], eq + 1, sizeof(cmd->val[0]) - 1);
        cmd->nargs++;
    }
    return 0;
}

const char *rtj_cmd_get(const rtj_cmd_t *cmd, const char *key) {
    for (int i = 0; i < cmd->nargs; i++) if (!strcmp(cmd->key[i], key)) return cmd->val[i];
    return NULL;
}

void rtj_wire_set_fd(int fd) {
    pthread_mutex_lock(&g_wlock);
    g_fd = fd;
    pthread_mutex_unlock(&g_wlock);
}

static int write_all(int fd, const char *p, size_t len) {
    while (len > 0) {
#ifdef MSG_NOSIGNAL
        ssize_t n = send(fd, p, len, MSG_NOSIGNAL);
#else
        ssize_t n = send(fd, p, len, 0);
#endif
        if (n < 0) { if (errno == EINTR) continue; return -1; }
        p += n; len -= (size_t)n;
    }
    return 0;
}

int rtj_wire_send(const char *line, size_t len) {
    int rc;
    pthread_mutex_lock(&g_wlock);
    rc = g_fd >= 0 ? write_all(g_fd, line, len) : -1;
    pthread_mutex_unlock(&g_wlock);
    return rc;
}

int rtj_wire_sendf(const char *fmt, ...) {
    char buf[2048];
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(buf, sizeof(buf) - 2, fmt, ap);
    va_end(ap);
    if (n < 0) return -1;
    if ((size_t)n > sizeof(buf) - 2) n = (int)sizeof(buf) - 2;
    buf[n++] = '\n';
    return rtj_wire_send(buf, (size_t)n);
}

void rtj_json_escape(char *dst, size_t dstlen, const char *s) {
    size_t o = 0;
    for (; s && *s && o + 7 < dstlen; s++) {
        unsigned char c = (unsigned char)*s;
        if (c == '"' || c == '\\') { dst[o++] = '\\'; dst[o++] = (char)c; }
        else if (c < 0x20) o += (size_t)snprintf(dst + o, dstlen - o, "\\u%04x", c);
        else dst[o++] = (char)c;
    }
    dst[o] = 0;
}

int rtj_wire_send_error(const char *run, const char *code, const char *fmt, ...) {
    char msg[512], emsg[1100], erun[80];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(msg, sizeof(msg), fmt, ap);
    va_end(ap);
    rtj_json_escape(emsg, sizeof(emsg), msg);
    if (run) {
        rtj_json_escape(erun, sizeof(erun), run);
        return rtj_wire_sendf("{\"type\":\"error\",\"run\":\"%s\",\"code\":\"%s\",\"message\":\"%s\"}", erun, code, emsg);
    }
    return rtj_wire_sendf("{\"type\":\"error\",\"run\":null,\"code\":\"%s\",\"message\":\"%s\"}", code, emsg);
}

int rtj_wire_send_batch(const char *run, const char *metric, uint64_t seq, uint64_t first_index, uint64_t period_ns,
                        const uint32_t *lat, size_t n) {
    /* worst case 11 chars per sample */
    size_t cap = 256 + n * 11;
    char *buf = (char *)malloc(cap);
    if (!buf) return -1;
    size_t o = (size_t)snprintf(buf, cap,
        "{\"type\":\"batch\",\"run\":\"%s\",\"metric\":\"%s\",\"seq\":%llu,\"first_index\":%llu,\"period_ns\":%llu,\"lat_ns\":[",
        run, metric, (unsigned long long)seq, (unsigned long long)first_index, (unsigned long long)period_ns);
    for (size_t i = 0; i < n; i++) o += (size_t)snprintf(buf + o, cap - o, i ? ",%u" : "%u", lat[i]);
    o += (size_t)snprintf(buf + o, cap - o, "]}\n");
    int rc = rtj_wire_send(buf, o);
    free(buf);
    return rc;
}
