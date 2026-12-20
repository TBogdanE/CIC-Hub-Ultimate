#ifndef CAP_ZBE_H
#define CAP_ZBE_H

#include <stdint.h>

#define CAP_ZBE_SHM_PATH   "/dev/shmem/ca_zbe.bin"
#define CAP_ZBE_MAGIC      0x3145425Au /* "ZBE1" */
#define CAP_ZBE_RING_CAP   30u

#define CAP_ZBE_KIND_BTN   1u
#define CAP_ZBE_KIND_ROT   2u

#define CAP_ZBE_CLUSTER_CENTRAL 0u
#define CAP_ZBE_CLUSTER_TILT    29u
#define CAP_ZBE_CLUSTER_KNOB    30u

/* Central cluster (cluster == 0) sensor bitmasks verified on 9283417A & 9283426A */
#define CAP_ZBE_KEY_MENU   1u
#define CAP_ZBE_KEY_BACK   2u
#define CAP_ZBE_KEY_OPTION 4u
#define CAP_ZBE_KEY_RADIO  8u
#define CAP_ZBE_KEY_CD     16u
#define CAP_ZBE_KEY_NAV    32u
#define CAP_ZBE_KEY_TEL    64u

/* Rotary sensor values */
#define CAP_ZBE_ROT_CW     1u
#define CAP_ZBE_ROT_CCW    2u

/* Tilt direction bits (cluster == 29, same value in sensor and delta; 0 = released) */
#define CAP_ZBE_TILT_UP    1u
#define CAP_ZBE_TILT_RIGHT 2u
#define CAP_ZBE_TILT_DOWN  4u
#define CAP_ZBE_TILT_LEFT  8u

typedef struct {
    uint32_t packed; /* kind | (cluster<<8) | (sensor<<16) | (pressed<<24) */
    int32_t  delta;
} cap_zbe_entry_t;

typedef struct {
    volatile uint32_t magic;
    volatile uint32_t write_idx;
    volatile uint32_t last_rot_pos;
    volatile uint32_t active;
    cap_zbe_entry_t ring[CAP_ZBE_RING_CAP];
    volatile uint32_t hmi_pid; /* 0 from a libcap_ext.so before 2026-12-13 */
} cap_zbe_shm_t;

static inline uint32_t cap_zbe_pack(uint32_t kind, uint32_t cluster, uint32_t sensor, uint32_t pressed) {
    return (kind & 0xFFu)
         | ((cluster & 0xFFu) << 8)
         | ((sensor & 0xFFu) << 16)
         | ((pressed & 0xFFu) << 24);
}

#endif
