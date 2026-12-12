/* Lock-free single-producer / single-consumer ring of uint32_t nanosecond samples.
 * Producer = measurement thread (never blocks, never allocates), consumer = reporter thread. */
#ifndef RTJ_RING_H
#define RTJ_RING_H
#include <stdatomic.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    uint32_t *buf;
    uint32_t mask;
    _Atomic uint64_t head;     /* written by producer */
    _Atomic uint64_t tail;     /* written by consumer */
    _Atomic uint64_t dropped;  /* samples lost because the ring was full */
} rtj_ring_t;

static inline int rtj_ring_init(rtj_ring_t *r, unsigned order) {
    size_t cap = (size_t)1 << order;
    r->buf = (uint32_t *)malloc(cap * sizeof(uint32_t));
    if (!r->buf) return -1;
    memset(r->buf, 0, cap * sizeof(uint32_t));   /* pre-fault every page before t0 */
    r->mask = (uint32_t)(cap - 1);
    atomic_init(&r->head, 0);
    atomic_init(&r->tail, 0);
    atomic_init(&r->dropped, 0);
    return 0;
}

static inline void rtj_ring_reset(rtj_ring_t *r) {
    atomic_store(&r->head, 0);
    atomic_store(&r->tail, 0);
    atomic_store(&r->dropped, 0);
}

static inline void rtj_ring_free(rtj_ring_t *r) { free(r->buf); r->buf = NULL; }

/* producer: hot path */
static inline void rtj_ring_push(rtj_ring_t *r, uint64_t ns) {
    uint64_t h = atomic_load_explicit(&r->head, memory_order_relaxed);
    uint64_t t = atomic_load_explicit(&r->tail, memory_order_acquire);
    if (h - t > r->mask) { atomic_fetch_add_explicit(&r->dropped, 1, memory_order_relaxed); return; }
    r->buf[h & r->mask] = ns > UINT32_MAX ? UINT32_MAX : (uint32_t)ns;   /* saturating */
    atomic_store_explicit(&r->head, h + 1, memory_order_release);
}

/* consumer: copy up to max samples out, returns count */
static inline size_t rtj_ring_pop(rtj_ring_t *r, uint32_t *out, size_t max) {
    uint64_t t = atomic_load_explicit(&r->tail, memory_order_relaxed);
    uint64_t h = atomic_load_explicit(&r->head, memory_order_acquire);
    size_t n = (size_t)(h - t);
    if (n > max) n = max;
    for (size_t i = 0; i < n; i++) out[i] = r->buf[(t + i) & r->mask];
    atomic_store_explicit(&r->tail, t + n, memory_order_release);
    return n;
}

static inline uint64_t rtj_ring_count(rtj_ring_t *r) {
    return atomic_load_explicit(&r->head, memory_order_acquire) - atomic_load_explicit(&r->tail, memory_order_acquire);
}
#endif
