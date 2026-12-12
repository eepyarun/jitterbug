#ifndef STUB_SYSPAGE_H
#define STUB_SYSPAGE_H
#include <stdint.h>
struct qtime_entry { uint64_t cycles_per_sec; uint64_t nsec_tod_adjust; int64_t boot_time; };
struct syspage_entry { uint16_t size, total_size, type, num_cpu; };
extern struct syspage_entry *_syspage_ptr;
#define SYSPAGE_ENTRY(name) ((struct name##_entry *)0)
#endif
