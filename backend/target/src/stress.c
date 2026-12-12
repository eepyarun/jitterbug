/* jitterbug-stress: background load at a chosen priority/policy.
 * Usage: jitterbug-stress --workload cpu|io --threads N (0 = one per CPU) --priority P --policy RR|FIFO|OTHER [--dir /tmp]
 * cpu: busy loops with integer + float math.  io: 64 KB write + fsync + read on a file under --dir (falls back to /data),
 * plus a little CPU burn. Runs until killed (the probe kills it on done/STOP/disconnect). */
#include "common.h"
#include <fcntl.h>
#include <pthread.h>
#include <signal.h>
#include <sys/stat.h>

static volatile sig_atomic_t g_quit = 0;
static void on_sig(int s) { (void)s; g_quit = 1; }

typedef struct { int io; int policy; int priority; char dir[256]; int idx; } worker_arg_t;

static volatile double g_sink;

static void burn(unsigned iters) {
    double x = 1.000001;
    unsigned v = 2166136261u;
    for (unsigned i = 0; i < iters; i++) { x = x * 1.0000001 + 0.5 / (x + 1.0); v = (v ^ i) * 16777619u; }
    g_sink = x + v;
}

static void *worker(void *p) {
    worker_arg_t *a = (worker_arg_t *)p;
    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = a->priority;   /* QNX: priorities 1..63 apply to all policies */
    int rc = pthread_setschedparam(pthread_self(), a->policy, &sp);
    if (rc != 0) fprintf(stderr, "jitterbug-stress: pthread_setschedparam(%s, %d) failed: %s (running at default priority)\n",
                         rtj_policy_name(a->policy), a->priority, strerror(rc));
    if (!a->io) {
        while (!g_quit) burn(1u << 20);
        return NULL;
    }
    static char block[64 * 1024];
    char path[320];
    memset(block, 0x5A, sizeof(block));
    snprintf(path, sizeof(path), "%s/jitterbug-stress-%d-%d.dat", a->dir, (int)getpid(), a->idx);
    int fd = open(path, O_RDWR | O_CREAT | O_TRUNC, 0600);
    if (fd < 0) {
        snprintf(path, sizeof(path), "/data/jitterbug-stress-%d-%d.dat", (int)getpid(), a->idx);
        fd = open(path, O_RDWR | O_CREAT | O_TRUNC, 0600);
    }
    if (fd < 0) {
        fprintf(stderr, "jitterbug-stress: no writable directory for I/O load (%s, /data): %s; falling back to CPU load\n", a->dir, strerror(errno));
        while (!g_quit) burn(1u << 20);
        return NULL;
    }
    while (!g_quit) {
        if (lseek(fd, 0, SEEK_SET) < 0 || write(fd, block, sizeof(block)) < 0) break;
        fsync(fd);
        lseek(fd, 0, SEEK_SET);
        if (read(fd, block, sizeof(block)) < 0) break;
        burn(1u << 14);
    }
    close(fd);
    unlink(path);
    return NULL;
}

int main(int argc, char **argv) {
    int io = 0, threads = 1, priority = 10, policy = SCHED_RR;
    char dir[256] = "/tmp";
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "--workload") && i + 1 < argc) io = !strcmp(argv[++i], "io");
        else if (!strcmp(argv[i], "--threads") && i + 1 < argc) threads = atoi(argv[++i]);
        else if (!strcmp(argv[i], "--priority") && i + 1 < argc) priority = atoi(argv[++i]);
        else if (!strcmp(argv[i], "--policy") && i + 1 < argc) { policy = rtj_policy_from_name(argv[++i]); if (policy < 0) policy = SCHED_RR; }
        else if (!strcmp(argv[i], "--dir") && i + 1 < argc) snprintf(dir, sizeof(dir), "%s", argv[++i]);
        else { fprintf(stderr, "usage: %s --workload cpu|io --threads N --priority P --policy RR|FIFO|OTHER [--dir DIR]\n", argv[0]); return 2; }
    }
    if (threads <= 0) threads = rtj_num_cpus();
    if (threads > 256) threads = 256;
    signal(SIGTERM, on_sig);
    signal(SIGINT, on_sig);
    pthread_t *tids = (pthread_t *)calloc((size_t)threads, sizeof(pthread_t));
    worker_arg_t *args = (worker_arg_t *)calloc((size_t)threads, sizeof(worker_arg_t));
    if (!tids || !args) return 1;
    for (int i = 0; i < threads; i++) {
        args[i].io = io; args[i].policy = policy; args[i].priority = priority; args[i].idx = i;
        snprintf(args[i].dir, sizeof(args[i].dir), "%s", dir);
        if (pthread_create(&tids[i], NULL, worker, &args[i]) != 0) { fprintf(stderr, "jitterbug-stress: pthread_create failed\n"); return 1; }
    }
    for (int i = 0; i < threads; i++) pthread_join(tids[i], NULL);
    return 0;
}
