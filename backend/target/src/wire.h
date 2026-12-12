/* Wire protocol v1 helpers (API_CONTRACT section 6): NDJSON out, "VERB key=value ..." in. */
#ifndef RTJ_WIRE_H
#define RTJ_WIRE_H
#include <stddef.h>
#include <stdint.h>

#define RTJ_MAX_ARGS 32

typedef struct {
    char verb[16];
    int nargs;
    char key[RTJ_MAX_ARGS][32];
    char val[RTJ_MAX_ARGS][64];
} rtj_cmd_t;

/* Parse one command line (modifies nothing; copies into cmd). Returns 0 on success. */
int rtj_parse_cmd(const char *line, rtj_cmd_t *cmd);
const char *rtj_cmd_get(const rtj_cmd_t *cmd, const char *key);

/* Thread-safe line output to the connected client (serialised by an internal mutex). Returns -1 if the write failed. */
void rtj_wire_set_fd(int fd);
int rtj_wire_send(const char *line, size_t len);
int rtj_wire_sendf(const char *fmt, ...) __attribute__((format(printf, 1, 2)));
/* {"type":"batch",...,"lat_ns":[...]} */
int rtj_wire_send_batch(const char *run, const char *metric, uint64_t seq, uint64_t first_index, uint64_t period_ns,
                        const uint32_t *lat, size_t n);
int rtj_wire_send_error(const char *run, const char *code, const char *fmt, ...) __attribute__((format(printf, 3, 4)));
/* Copy s into dst escaping JSON specials (", \, control chars). */
void rtj_json_escape(char *dst, size_t dstlen, const char *s);
#endif
