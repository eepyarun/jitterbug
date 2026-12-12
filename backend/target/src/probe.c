/* jitterbug-probe: listens on TCP 7700, serves one host collector, speaks wire protocol v1 (API_CONTRACT section 6).
 * Usage: jitterbug-probe [--port 7700] [--bindir DIR] [--io-dir DIR] [--no-resmgr] [-v]
 * Must run as root on QNX (SCHED_FIFO/high priorities, mlockall, public channel, /dev/jitterbug). */
#include "probe.h"
#include "wire.h"
#include <arpa/inet.h>
#include <fcntl.h>
#include <libgen.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/time.h>      /* struct timeval for SO_SNDTIMEO */
#include <sys/utsname.h>
#include <sys/wait.h>

extern char **environ;

rtj_state_t g_st;
static int g_verbose = 0;
static char g_bindir[512] = ".";
static char g_iodir[256] = "/tmp";

#define LOG(...) do { if (g_verbose) { fprintf(stderr, "jitterbug-probe: " __VA_ARGS__); fputc('\n', stderr); } } while (0)

/* ------------------------------------------------------------------ children */
static pid_t spawn_child(const char *prog, char *const argv[]) {
    char path[700];
    pid_t pid;
    snprintf(path, sizeof(path), "%s/%s", g_bindir, prog);
    int rc = posix_spawn(&pid, path, NULL, NULL, argv, environ);
    if (rc != 0) { errno = rc; return -1; }
    return pid;
}

static void kill_child(pid_t pid) {
    if (pid <= 0) return;
    kill(pid, SIGTERM);
    for (int i = 0; i < 50; i++) {                        /* up to 0.5 s */
        if (waitpid(pid, NULL, WNOHANG) == pid) return;
        struct timespec d = { 0, 10 * 1000 * 1000 };
        nanosleep(&d, NULL);
    }
    kill(pid, SIGKILL);
    waitpid(pid, NULL, 0);
}

static void kill_children(rtj_state_t *st) {
    for (int i = 0; i < st->n_stress; i++) kill_child(st->stress_pids[i]);
    st->n_stress = 0;
    kill_child(st->echo_pid);
    st->echo_pid = 0;
}

/* ------------------------------------------------------------------ reporter thread */
static void *reporter_main(void *arg) {
    rtj_state_t *st = (rtj_state_t *)arg;
    const rtj_config_t *c = &st->cfg;
    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = RTJ_REPORTER_PRIO;
    pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);   /* best effort: survives the default load at 10 */

    const size_t chunk = 65536;
    uint32_t *tmp = (uint32_t *)malloc(chunk * sizeof(uint32_t));
    uint64_t idx_w = 0, idx_r = 0, seq_w = 0, seq_r = 0;
    const uint64_t period_ns = (uint64_t)c->period_us * 1000ull;
    uint64_t next = rtj_now_ns() + 250000000ull, last_hb = rtj_now_ns();
    int alive = tmp != NULL;
    if (!tmp) rtj_wire_send_error(c->run, "E_INTERNAL", "reporter: out of memory");

    while (alive) {
        struct timespec ts = rtj_ts(next);
        while (clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, NULL) == EINTR) {}
        next += 250000000ull;
        int done = atomic_load(&st->meas_done);       /* read BEFORE draining so nothing produced earlier is left behind */
        size_t n;
        while (alive && (n = rtj_ring_pop(&st->wake, tmp, chunk)) > 0) {
            if (rtj_wire_send_batch(c->run, "wake", seq_w++, idx_w, period_ns, tmp, n) < 0) alive = 0;
            idx_w += n;
        }
        while (alive && (n = rtj_ring_pop(&st->rtt, tmp, chunk)) > 0) {
            if (rtj_wire_send_batch(c->run, "rtt", seq_r++, idx_r, period_ns, tmp, n) < 0) alive = 0;
            idx_r += n;
        }
        if (!alive) break;
        uint64_t dropped = atomic_load(&st->wake.dropped) + atomic_load(&st->rtt.dropped);
        uint64_t now = rtj_now_ns();
        if (now - last_hb >= 1000000000ull) {
            last_hb = now;
            if (rtj_wire_sendf("{\"type\":\"heartbeat\",\"run\":\"%s\",\"t_ns\":%llu,\"emitted\":{\"wake\":%llu,\"rtt\":%llu},\"dropped\":%llu}",
                               c->run, (unsigned long long)now, (unsigned long long)idx_w, (unsigned long long)idx_r,
                               (unsigned long long)dropped) < 0) break;
        }
        if (done) {
            kill_children(st);                         /* contract: done is sent after stress + echo are killed */
            if (atomic_load(&st->meas_failed)) {
                rtj_wire_send_error(c->run, st->err_code, "%s", st->err_msg);   /* run-level error: no done follows */
            } else {
                rtj_wire_sendf("{\"type\":\"done\",\"run\":\"%s\",\"reason\":\"%s\",\"emitted\":{\"wake\":%llu,\"rtt\":%llu},\"dropped\":%llu,\"duration_ns\":%llu}",
                               c->run, atomic_load(&st->stop) ? "stopped" : "completed", (unsigned long long)idx_w,
                               (unsigned long long)idx_r, (unsigned long long)dropped, (unsigned long long)(st->end_ns - st->t0_ns));
            }
            LOG("run %s finished (wake=%llu rtt=%llu dropped=%llu)", c->run, (unsigned long long)idx_w, (unsigned long long)idx_r,
                (unsigned long long)dropped);
            break;
        }
    }
    free(tmp);
    atomic_store(&st->running, 0);
    atomic_store(&st->rep_finished, 1);
    return NULL;
}

/* ------------------------------------------------------------------ run control */
static int run_active(void) { return g_st.threads_started; }

/* stop the active run (if any) and wait for both threads; used on disconnect/QUIT and after normal completion */
static void run_cleanup(int force_stop) {
    rtj_state_t *st = &g_st;
    if (!st->threads_started) return;
    if (force_stop) atomic_store(&st->stop, 1);
    pthread_join(st->meas_thr, NULL);
    pthread_join(st->rep_thr, NULL);
    kill_children(st);
    st->threads_started = 0;
    atomic_store(&st->running, 0);
}

static int parse_uint(const char *s, unsigned lo, unsigned hi, unsigned *out) {
    if (!s || !*s) return -1;
    char *end;
    unsigned long v = strtoul(s, &end, 10);
    if (*end || v < lo || v > hi) return -1;
    *out = (unsigned)v;
    return 0;
}

static void handle_start(const rtj_cmd_t *cmd) {
    rtj_state_t *st = &g_st;
    rtj_config_t c;
    const char *run = rtj_cmd_get(cmd, "run");
    memset(&c, 0, sizeof(c));
    if (run_active()) { rtj_wire_send_error(run, "E_BUSY", "a run is already active"); return; }
    if (!run || strlen(run) >= sizeof(c.run) || strchr(run, '"') || strchr(run, '\\')) { rtj_wire_send_error(NULL, "E_BAD_CMD", "missing or bad run="); return; }
    snprintf(c.run, sizeof(c.run), "%s", run);
    const char *wl = rtj_cmd_get(cmd, "workload");
    if (wl && !strcmp(wl, "idle")) c.workload = RTJ_WL_IDLE;
    else if (wl && !strcmp(wl, "cpu_stress")) c.workload = RTJ_WL_CPU;
    else if (wl && !strcmp(wl, "io_stress")) c.workload = RTJ_WL_IO;
    else { rtj_wire_send_error(run, "E_BAD_CMD", "bad workload="); return; }
    c.policy = rtj_policy_from_name(rtj_cmd_get(cmd, "policy"));
    c.stress_policy = rtj_policy_from_name(rtj_cmd_get(cmd, "stress_policy"));
    if (c.policy < 0 || c.stress_policy < 0) { rtj_wire_send_error(run, "E_BAD_CMD", "bad policy= or stress_policy="); return; }
    unsigned prio, sprio, mlk;
    if (parse_uint(rtj_cmd_get(cmd, "priority"), 1, 255, &prio) || parse_uint(rtj_cmd_get(cmd, "stress_priority"), 1, 255, &sprio) ||
        parse_uint(rtj_cmd_get(cmd, "period_us"), 100, 1000000, &c.period_us) ||
        parse_uint(rtj_cmd_get(cmd, "payload_bytes"), 8, RTJ_MAX_PAYLOAD, &c.payload_bytes) ||
        parse_uint(rtj_cmd_get(cmd, "duration_s"), 1, 3600, &c.duration_s) ||
        parse_uint(rtj_cmd_get(cmd, "stress_threads"), 0, RTJ_MAX_STRESS, &c.stress_threads) ||
        parse_uint(rtj_cmd_get(cmd, "mlockall"), 0, 1, &mlk)) {
        rtj_wire_send_error(run, "E_BAD_CMD", "bad or missing numeric argument");
        return;
    }
    int pmin = sched_get_priority_min(c.policy), pmax = sched_get_priority_max(c.policy);
    if ((int)prio < pmin || (int)prio > pmax) { rtj_wire_send_error(run, "E_SCHED", "priority %u outside %d..%d for %s", prio, pmin, pmax, rtj_policy_name(c.policy)); return; }
    c.priority = (int)prio; c.stress_priority = (int)sprio; c.mlock = (int)mlk;
    const char *rm = rtj_cmd_get(cmd, "runmask");
    if (rm && strcmp(rm, "none")) {
        unsigned v;
        if (parse_uint(rm, 1, 0xFFFFFFFFu, &v)) { rtj_wire_send_error(run, "E_BAD_CMD", "bad runmask="); return; }
        c.has_runmask = 1; c.runmask = v;
    }
    const char *ms = rtj_cmd_get(cmd, "measure");
    c.m_wake = !ms || strstr(ms, "wake") != NULL;
    c.m_rtt = !ms || strstr(ms, "rtt") != NULL;
    if (!c.m_wake && !c.m_rtt) { rtj_wire_send_error(run, "E_BAD_CMD", "bad measure="); return; }

    /* reset state */
    st->cfg = c;
    rtj_ring_reset(&st->wake);
    rtj_ring_reset(&st->rtt);
    atomic_store(&st->stop, 0); atomic_store(&st->meas_done, 0); atomic_store(&st->meas_failed, 0); atomic_store(&st->rep_finished, 0);
    atomic_store(&st->n_wake, 0); atomic_store(&st->n_rtt, 0);
    atomic_store(&st->last_wake, 0); atomic_store(&st->last_rtt, 0); atomic_store(&st->max_wake, 0); atomic_store(&st->max_rtt, 0);
    st->n_stress = 0; st->echo_pid = 0;

    /* echo server (separate process -> genuine cross-process native message pass) */
    if (c.m_rtt) {
        char *eargv[] = { "jitterbug-echo", NULL };
        st->echo_pid = spawn_child("jitterbug-echo", eargv);
        if (st->echo_pid < 0) { st->echo_pid = 0; rtj_wire_send_error(run, "E_SPAWN", "cannot spawn %s/jitterbug-echo: %s", g_bindir, strerror(errno)); return; }
    }
    /* stress load: one single-threaded process per thread so pidin shows each one */
    if (c.workload != RTJ_WL_IDLE) {
        int n = c.stress_threads ? (int)c.stress_threads : rtj_num_cpus();
        if (n > RTJ_MAX_STRESS) n = RTJ_MAX_STRESS;
        char sprio_s[8], dir_s[260];
        snprintf(sprio_s, sizeof(sprio_s), "%d", c.stress_priority);
        snprintf(dir_s, sizeof(dir_s), "%s", g_iodir);
        const char *pol = c.stress_policy == SCHED_FIFO ? "FIFO" : c.stress_policy == SCHED_RR ? "RR" : "OTHER";
        for (int i = 0; i < n; i++) {
            char *sargv[] = { "jitterbug-stress", "--workload", c.workload == RTJ_WL_IO ? "io" : "cpu", "--threads", "1",
                              "--priority", sprio_s, "--policy", (char *)pol, "--dir", dir_s, NULL };
            pid_t pid = spawn_child("jitterbug-stress", sargv);
            if (pid < 0) {
                int e = errno;
                kill_children(st);
                rtj_wire_send_error(run, "E_SPAWN", "cannot spawn %s/jitterbug-stress: %s", g_bindir, strerror(e));
                return;
            }
            st->stress_pids[st->n_stress++] = pid;
        }
    }
    /* measurement thread: applies policy/priority/runmask/mlockall, connects to echo, fixes t0 */
    if (rtj_measure_start(st) != 0) {
        kill_children(st);
        rtj_wire_send_error(run, st->err_code, "%s", st->err_msg);
        return;
    }
    atomic_store(&st->running, 1);
    char pids[RTJ_MAX_STRESS * 12 + 4];
    size_t o = 0;
    pids[0] = 0;
    for (int i = 0; i < st->n_stress; i++) o += (size_t)snprintf(pids + o, sizeof(pids) - o, i ? ",%d" : "%d", (int)st->stress_pids[i]);
    rtj_wire_sendf("{\"type\":\"started\",\"run\":\"%s\",\"t0_ns\":%llu,\"stress_pids\":[%s],\"echo_pid\":%d}",
                   c.run, (unsigned long long)st->t0_ns, pids, (int)st->echo_pid);
    if (pthread_create(&st->rep_thr, NULL, reporter_main, st) != 0) {
        atomic_store(&st->stop, 1);
        pthread_join(st->meas_thr, NULL);
        kill_children(st);
        rtj_wire_send_error(run, "E_INTERNAL", "pthread_create(reporter) failed");
        return;
    }
    st->threads_started = 1;
    LOG("run %s started: %s prio=%d period=%uus duration=%us workload=%d stress=%d", c.run, rtj_policy_name(c.policy), c.priority,
        c.period_us, c.duration_s, c.workload, st->n_stress);
}

static void send_hello(void) {
    struct utsname u;
    struct timespec res = { 0, 0 };
    char os[160], rel[96], arch[96], host[160];
    uint64_t cps = 0;
    uname(&u);
    clock_getres(CLOCK_MONOTONIC, &res);
#ifdef __QNX__
    cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    /* uname() sysname is "QNX"; the contract reports "QNX Neutrino" / "8.0.0" */
    rtj_json_escape(os, sizeof(os), strcmp(u.sysname, "QNX") == 0 ? "QNX Neutrino" : u.sysname);
#else
    char tmp[160];
    snprintf(tmp, sizeof(tmp), "%s (simulated: host shim build, not QNX)", u.sysname);
    rtj_json_escape(os, sizeof(os), tmp);
#endif
    rtj_json_escape(rel, sizeof(rel), u.release);
    rtj_json_escape(arch, sizeof(arch), u.machine);
    rtj_json_escape(host, sizeof(host), u.nodename);
    rtj_wire_sendf("{\"type\":\"hello\",\"proto\":%d,\"probe_version\":\"%s\",\"os\":\"%s\",\"os_release\":\"%s\",\"arch\":\"%s\","
                   "\"hostname\":\"%s\",\"cpus\":%d,\"cycles_per_sec\":%llu,\"clock_res_ns\":%llu,\"prio_min\":%d,\"prio_max\":%d}",
                   RTJ_PROTO, RTJ_PROBE_VERSION, os, rel, arch, host, rtj_num_cpus(), (unsigned long long)cps,
                   (unsigned long long)res.tv_sec * 1000000000ull + (unsigned long long)res.tv_nsec,
                   sched_get_priority_min(SCHED_FIFO), sched_get_priority_max(SCHED_FIFO));
}

/* returns 0 to keep the client, -1 to close it */
static int handle_line(const char *line) {
    rtj_cmd_t cmd;
    if (rtj_parse_cmd(line, &cmd) != 0) return 0;
    LOG("cmd: %s", line);
    if (!strcmp(cmd.verb, "PING")) {
        rtj_wire_sendf("{\"type\":\"pong\",\"t_ns\":%llu}", (unsigned long long)rtj_now_ns());
    } else if (!strcmp(cmd.verb, "START")) {
        handle_start(&cmd);
    } else if (!strcmp(cmd.verb, "STOP")) {
        const char *run = rtj_cmd_get(&cmd, "run");
        if (run_active() && (!run || !strcmp(run, g_st.cfg.run))) atomic_store(&g_st.stop, 1);
        else rtj_wire_send_error(run, "E_BAD_CMD", "no such active run");
    } else if (!strcmp(cmd.verb, "QUIT")) {
        return -1;
    } else {
        rtj_wire_send_error(NULL, "E_BAD_CMD", "unknown command %.32s", cmd.verb);
    }
    return 0;
}

static void usage(const char *p) {
    fprintf(stderr, "usage: %s [--port N] [--bindir DIR] [--io-dir DIR] [--no-resmgr] [-v]\n", p);
}

int main(int argc, char **argv) {
    int port = RTJ_DEFAULT_PORT, use_resmgr = 1;
    char self[512];
    snprintf(self, sizeof(self), "%s", argv[0]);
    snprintf(g_bindir, sizeof(g_bindir), "%s", dirname(self));
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "--port") && i + 1 < argc) port = atoi(argv[++i]);
        else if (!strcmp(argv[i], "--bindir") && i + 1 < argc) snprintf(g_bindir, sizeof(g_bindir), "%s", argv[++i]);
        else if (!strcmp(argv[i], "--io-dir") && i + 1 < argc) snprintf(g_iodir, sizeof(g_iodir), "%s", argv[++i]);
        else if (!strcmp(argv[i], "--no-resmgr")) use_resmgr = 0;
        else if (!strcmp(argv[i], "-v")) g_verbose = 1;
        else { usage(argv[0]); return 2; }
    }
    signal(SIGPIPE, SIG_IGN);
    memset(&g_st, 0, sizeof(g_st));
    pthread_mutex_init(&g_st.lock, NULL);
    pthread_cond_init(&g_st.cond, NULL);
    if (rtj_ring_init(&g_st.wake, RTJ_RING_ORDER) || rtj_ring_init(&g_st.rtt, RTJ_RING_ORDER)) {
        fprintf(stderr, "jitterbug-probe: cannot allocate ring buffers\n");
        return 1;
    }
    if (use_resmgr && rtj_resmgr_start("/dev/jitterbug") != 0) fprintf(stderr, "jitterbug-probe: /dev/jitterbug not available (continuing)\n");

    int lfd = socket(AF_INET, SOCK_STREAM, 0);
    int one = 1;
    setsockopt(lfd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
    struct sockaddr_in sa;
    memset(&sa, 0, sizeof(sa));
    sa.sin_family = AF_INET;
    sa.sin_addr.s_addr = htonl(INADDR_ANY);
    sa.sin_port = htons((uint16_t)port);
    if (lfd < 0 || bind(lfd, (struct sockaddr *)&sa, sizeof(sa)) < 0 || listen(lfd, 4) < 0) {
        fprintf(stderr, "jitterbug-probe: cannot listen on :%d: %s\n", port, strerror(errno));
        return 1;
    }
    fprintf(stderr, "jitterbug-probe %s listening on 0.0.0.0:%d (proto %d, bindir %s)%s\n", RTJ_PROBE_VERSION, port, RTJ_PROTO, g_bindir,
            RTJ_HOST_SHIM ? " [HOST SHIM BUILD: not QNX, protocol testing only]" : "");

    int cfd = -1;
    char lbuf[4096];
    size_t llen = 0;
    for (;;) {
        struct pollfd pf[2];
        pf[0].fd = lfd; pf[0].events = POLLIN; pf[0].revents = 0;
        pf[1].fd = cfd; pf[1].events = POLLIN; pf[1].revents = 0;
        int n = poll(pf, cfd >= 0 ? 2 : 1, 100);
        /* reap a finished run */
        if (g_st.threads_started && atomic_load(&g_st.rep_finished)) run_cleanup(1);
        if (n < 0) { if (errno == EINTR) continue; perror("poll"); break; }
        if (pf[0].revents & POLLIN) {
            int nfd = accept(lfd, NULL, NULL);
            if (nfd >= 0) {
                if (cfd >= 0) {
                    const char *busy = "{\"type\":\"error\",\"run\":null,\"code\":\"E_BUSY\",\"message\":\"probe already serves a client\"}\n";
                    (void)!write(nfd, busy, strlen(busy));
                    close(nfd);
                } else {
                    cfd = nfd;
                    setsockopt(cfd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof(one));
                    struct timeval stv = { 5, 0 };   /* a stuck client must not block the reporter forever */
                    setsockopt(cfd, SOL_SOCKET, SO_SNDTIMEO, &stv, sizeof(stv));
                    llen = 0;
                    rtj_wire_set_fd(cfd);
                    LOG("client connected");
                    send_hello();
                }
            }
        }
        if (cfd >= 0 && (pf[1].revents & (POLLIN | POLLHUP | POLLERR))) {
            ssize_t r = read(cfd, lbuf + llen, sizeof(lbuf) - 1 - llen);
            int close_client = r <= 0;
            if (r > 0) {
                llen += (size_t)r;
                lbuf[llen] = 0;
                char *start = lbuf, *nl;
                while (!close_client && (nl = strchr(start, '\n')) != NULL) {
                    *nl = 0;
                    if (handle_line(start) < 0) close_client = 1;
                    start = nl + 1;
                }
                llen = strlen(start);
                memmove(lbuf, start, llen + 1);
                if (llen >= sizeof(lbuf) - 1) llen = 0;   /* overlong line: drop */
            }
            if (close_client) {
                LOG("client disconnected");
                run_cleanup(1);                 /* stop any run, kill stress/echo */
                rtj_wire_set_fd(-1);
                close(cfd);
                cfd = -1;
            }
        }
    }
    return 0;
}
