#ifndef STUB_IOMSG_H
#define STUB_IOMSG_H
#include <stdint.h>
#include <stddef.h>
#define _IO_CONNECT 0x100
#define _IO_MAX 0x1FF
#define _IO_XTYPE_MASK 0x0000FF00
#define _IO_XTYPE_NONE 0
typedef union { struct { uint16_t type; uint16_t combine_len; int32_t nbytes; uint32_t xtype; } i; } io_read_t;
#endif
