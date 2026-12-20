#ifndef QR_ENC_H
#define QR_ENC_H

#include <stdint.h>

#define QR_MAX_VERSION 6
#define QR_MAX_SIZE    41
#define QR_MAX_BYTES   106

typedef struct {
    int version;                               /* 1..6 */
    int size;                                  /* 21..41 */
    uint8_t mod[QR_MAX_SIZE * QR_MAX_SIZE];    /* 0 = light, 1 = dark */
} qr_code_t;

/* Pure-C, zero-FPU, zero-malloc ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level M, V1..V6).
 * Returns selected version (1..6) on success, or 0 on invalid/overflow input. */
int qr_encode_byte_m(const uint8_t *data, int len, qr_code_t *out);

#endif
