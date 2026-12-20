#ifndef CIC_OS_H
#define CIC_OS_H

/* The few system calls that differ between the CIC (QNX 6.3.2) and the PC test build. */

#include <stdint.h>
#include <stdio.h>
#include "cap_zbe.h"

void os_init(void);                     /* signals, priority, input ring */
void os_close(void);
uint32_t os_ticks_ms(void);
void os_sleep_ms(uint32_t ms);
int os_stop_requested(void);            /* told to stop, or HmiMain is gone */
void os_exit_soon(void);                /* the process ends within 5 seconds, whatever happens */
uint32_t os_free_ram(void);             /* bytes, 0 when unknown */
int os_zbe_next(cap_zbe_entry_t *ev);   /* 1 = event, 0 = none, -1 = events were lost */
int os_usb_root(int n, char *path, int size); /* n-th mounted stick, 0 when there is none */
uint32_t os_disk_free_kb(const char *path);   /* 0xFFFFFFFF when unknown */
int os_sync(FILE *f);                   /* 0 when the data is on the disk */

#endif
