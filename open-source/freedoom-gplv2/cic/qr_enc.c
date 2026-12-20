#include "qr_enc.h"
#include <string.h>

typedef struct {
    uint8_t size;
    uint8_t total_cw;
    uint8_t data_cw;
    uint8_t ec_per_blk;
    uint8_t n_blks;
    uint8_t data_per_blk;
    uint8_t align_pos; /* 0 for V1, single (a,a) center for V2..V6 */
} qr_spec_t;

/* ISO/IEC 18004 Table 9 for Versions 1..6, ECC Level M (all have group2 == 0). */
static const qr_spec_t kSpecs[QR_MAX_VERSION] = {
    {21,  26,  16, 10, 1, 16,  0}, /* V1: max 14 B */
    {25,  44,  28, 16, 1, 28, 18}, /* V2: max 26 B */
    {29,  70,  44, 26, 1, 44, 22}, /* V3: max 42 B */
    {33, 100,  64, 18, 2, 32, 26}, /* V4: max 62 B */
    {37, 134,  86, 24, 2, 43, 30}, /* V5: max 84 B */
    {41, 172, 108, 16, 4, 27, 34}  /* V6: max 106 B */
};

/* ISO/IEC 18004 Annex C: 15-bit BCH format strings for ECC Level M (00), masks 0..7. */
static const uint16_t kFmtM[8] = {
    0x5412u, 0x5125u, 0x5E7Cu, 0x5B4Bu, 0x45F9u, 0x40CEu, 0x4F97u, 0x4AA0u
};

static uint8_t gf_mul(uint8_t a, uint8_t b) {
    uint8_t r = 0;
    int i;
    for (i = 0; i < 8; i++) {
        uint8_t hi;
        if (b & 1u)
            r ^= a;
        hi = a & 0x80u;
        a = (uint8_t)(a << 1);
        if (hi)
            a ^= 0x1Du; /* x^8 + x^4 + x^3 + x^2 + 1 (0x11D) */
        b >>= 1;
    }
    return r;
}

static void rs_compute_ec(const uint8_t *data, int dlen, uint8_t *ec, int eclen) {
    uint8_t gen[32];
    int i, j;
    uint8_t root = 1;

    memset(gen, 0, sizeof(gen));
    gen[0] = 1;
    for (i = 0; i < eclen; i++) {
        for (j = i + 1; j >= 1; j--)
            gen[j] = (uint8_t)(gen[j] ^ gf_mul(gen[j - 1], root));
        root = gf_mul(root, 2u);
    }

    memset(ec, 0, (size_t)eclen);
    for (i = 0; i < dlen; i++) {
        uint8_t factor = (uint8_t)(data[i] ^ ec[0]);
        for (j = 0; j < eclen - 1; j++)
            ec[j] = (uint8_t)(ec[j + 1] ^ gf_mul(gen[j + 1], factor));
        ec[eclen - 1] = gf_mul(gen[eclen], factor);
    }
}

static void set_func(uint8_t *mod, uint8_t *is_func, int n, int x, int y, uint8_t v) {
    if (x < 0 || y < 0 || x >= n || y >= n)
        return;
    mod[y * n + x] = v;
    is_func[y * n + x] = 1;
}

static void draw_finder(uint8_t *mod, uint8_t *is_func, int n, int ox, int oy) {
    int dy, dx;
    for (dy = -1; dy <= 7; dy++) {
        for (dx = -1; dx <= 7; dx++) {
            int x = ox + dx;
            int y = oy + dy;
            uint8_t dark = 0;
            if (x < 0 || y < 0 || x >= n || y >= n)
                continue;
            if (dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6) {
                if (dx == 0 || dx == 6 || dy == 0 || dy == 6 ||
                    (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4))
                    dark = 1;
            }
            set_func(mod, is_func, n, x, y, dark);
        }
    }
}

static void draw_align(uint8_t *mod, uint8_t *is_func, int n, int cx, int cy) {
    int dy, dx;
    for (dy = -2; dy <= 2; dy++) {
        for (dx = -2; dx <= 2; dx++) {
            int adx = dx < 0 ? -dx : dx;
            int ady = dy < 0 ? -dy : dy;
            int m = adx > ady ? adx : ady;
            set_func(mod, is_func, n, cx + dx, cy + dy, (m == 0 || m == 2) ? 1u : 0u);
        }
    }
}

static void write_format(uint8_t *mod, uint8_t *is_func, int n, int mask) {
    uint16_t fmt = kFmtM[mask & 7];
    int i;
    for (i = 0; i < 15; i++) {
        uint8_t bit = (uint8_t)((fmt >> i) & 1u);
        /* Copy 1 (around top-left finder) */
        if (i <= 5)
            set_func(mod, is_func, n, 8, i, bit);
        else if (i == 6)
            set_func(mod, is_func, n, 8, 7, bit);
        else if (i == 7)
            set_func(mod, is_func, n, 8, 8, bit);
        else if (i == 8)
            set_func(mod, is_func, n, 7, 8, bit);
        else
            set_func(mod, is_func, n, 14 - i, 8, bit);

        /* Copy 2 (bottom-left & top-right) */
        if (i <= 7)
            set_func(mod, is_func, n, n - 1 - i, 8, bit);
        else
            set_func(mod, is_func, n, 8, n - 15 + i, bit);
    }
    /* Dark module (always dark) */
    set_func(mod, is_func, n, 8, n - 8, 1u);
}

static int mask_bit(int mask, int r, int c) {
    switch (mask) {
    case 0: return ((r + c) & 1) == 0;
    case 1: return (r & 1) == 0;
    case 2: return (c % 3) == 0;
    case 3: return ((r + c) % 3) == 0;
    case 4: return (((r >> 1) + (c / 3)) & 1) == 0;
    case 5: return ((r * c) & 1) + ((r * c) % 3) == 0;
    case 6: return ((((r * c) & 1) + ((r * c) % 3)) & 1) == 0;
    default: return ((((r + c) & 1) + ((r * c) % 3)) & 1) == 0;
    }
}

static int eval_penalty(const uint8_t *mod, int n) {
    int pen = 0;
    int r, c;
    int dark = 0;
    int total = n * n;

    /* N1 (runs >= 5) & N3 (finder-like 1:1:3:1:1 + 4 light) on rows and cols */
    for (r = 0; r < n; r++) {
        int r_run = 1, c_run = 1;
        uint8_t r_prev = mod[r * n];
        uint8_t c_prev = mod[r];
        uint32_t r_pat = r_prev;
        uint32_t c_pat = c_prev;
        for (c = 1; c < n; c++) {
            uint8_t rv = mod[r * n + c];
            uint8_t cv = mod[c * n + r];
            if (rv == r_prev) {
                r_run++;
            } else {
                if (r_run >= 5) pen += 3 + (r_run - 5);
                r_prev = rv;
                r_run = 1;
            }
            if (cv == c_prev) {
                c_run++;
            } else {
                if (c_run >= 5) pen += 3 + (c_run - 5);
                c_prev = cv;
                c_run = 1;
            }
            r_pat = ((r_pat << 1) | rv) & 0x7FFu;
            c_pat = ((c_pat << 1) | cv) & 0x7FFu;
            if (c >= 10) {
                if (r_pat == 0x5D0u || r_pat == 0x05Du) pen += 40;
                if (c_pat == 0x5D0u || c_pat == 0x05Du) pen += 40;
            }
        }
        if (r_run >= 5) pen += 3 + (r_run - 5);
        if (c_run >= 5) pen += 3 + (c_run - 5);
    }

    /* N2 (2x2 same-color blocks) & dark module count */
    for (r = 0; r < n; r++) {
        for (c = 0; c < n; c++) {
            uint8_t v = mod[r * n + c];
            dark += v;
            if (r + 1 < n && c + 1 < n) {
                if (v == mod[r * n + c + 1] &&
                    v == mod[(r + 1) * n + c] &&
                    v == mod[(r + 1) * n + c + 1])
                    pen += 3;
            }
        }
    }

    /* N4: integer exact floor(|100*dark/total - 50| / 5) * 10 */
    {
        int diff = dark * 20 - total * 10;
        if (diff < 0)
            diff = -diff;
        pen += (diff / total) * 10;
    }
    return pen;
}

int qr_encode_byte_m(const uint8_t *data, int len, qr_code_t *out) {
    int ver = 0;
    const qr_spec_t *sp;
    uint8_t dcw[112];
    uint8_t ec_blks[4][32];
    uint8_t stream[176];
    uint8_t base_mod[QR_MAX_SIZE * QR_MAX_SIZE];
    uint8_t is_func[QR_MAX_SIZE * QR_MAX_SIZE];
    uint8_t cand[QR_MAX_SIZE * QR_MAX_SIZE];
    int i, b, bit_pos, n, col, up;
    int best_mask = 0;
    int best_pen = 0x7FFFFFFF;

    if (!data || !out || len < 0 || len > QR_MAX_BYTES)
        return 0;

    for (i = 0; i < QR_MAX_VERSION; i++) {
        if (len <= (int)kSpecs[i].data_cw - 2) {
            ver = i + 1;
            break;
        }
    }
    if (ver == 0)
        return 0;
    sp = &kSpecs[ver - 1];
    n = sp->size;

    /* 1) Pack Byte mode (0100) + 8-bit length + payload + 4-bit terminator + pad bytes */
    memset(dcw, 0, sizeof(dcw));
    bit_pos = 0;
    /* Helper inline bit push: MSB first */
    {
        int total_data_bits = (int)sp->data_cw * 8;
        int mode_and_len[2];
        int k;
        mode_and_len[0] = 0x4; /* Byte mode (4 bits) */
        mode_and_len[1] = len; /* Count (8 bits) */
        for (k = 3; k >= 0; k--) {
            if ((mode_and_len[0] >> k) & 1)
                dcw[bit_pos >> 3] |= (uint8_t)(1u << (7 - (bit_pos & 7)));
            bit_pos++;
        }
        for (k = 7; k >= 0; k--) {
            if ((mode_and_len[1] >> k) & 1)
                dcw[bit_pos >> 3] |= (uint8_t)(1u << (7 - (bit_pos & 7)));
            bit_pos++;
        }
        for (i = 0; i < len; i++) {
            for (k = 7; k >= 0; k--) {
                if ((data[i] >> k) & 1)
                    dcw[bit_pos >> 3] |= (uint8_t)(1u << (7 - (bit_pos & 7)));
                bit_pos++;
            }
        }
        /* Up to 4 zero terminator bits, then pad to byte boundary */
        for (i = 0; i < 4 && bit_pos < total_data_bits; i++)
            bit_pos++;
        while ((bit_pos & 7) != 0)
            bit_pos++;
        i = bit_pos >> 3;
        k = 0;
        while (i < (int)sp->data_cw) {
            dcw[i++] = (k & 1) ? 0x11u : 0xECu;
            k++;
        }
    }

    /* 2) Compute RS ECC per block & interleave codewords */
    for (b = 0; b < (int)sp->n_blks; b++) {
        rs_compute_ec(dcw + b * sp->data_per_blk, sp->data_per_blk, ec_blks[b], sp->ec_per_blk);
    }
    i = 0;
    for (int d = 0; d < (int)sp->data_per_blk; d++) {
        for (b = 0; b < (int)sp->n_blks; b++)
            stream[i++] = dcw[b * sp->data_per_blk + d];
    }
    for (int e = 0; e < (int)sp->ec_per_blk; e++) {
        for (b = 0; b < (int)sp->n_blks; b++)
            stream[i++] = ec_blks[b][e];
    }

    /* 3) Draw fixed function patterns & reserve format info */
    memset(base_mod, 0, sizeof(base_mod));
    memset(is_func, 0, sizeof(is_func));
    draw_finder(base_mod, is_func, n, 0, 0);
    draw_finder(base_mod, is_func, n, n - 7, 0);
    draw_finder(base_mod, is_func, n, 0, n - 7);
    for (i = 8; i < n - 8; i++) {
        uint8_t dark = (uint8_t)((i & 1) == 0);
        set_func(base_mod, is_func, n, i, 6, dark);
        set_func(base_mod, is_func, n, 6, i, dark);
    }
    if (sp->align_pos > 0)
        draw_align(base_mod, is_func, n, sp->align_pos, sp->align_pos);
    write_format(base_mod, is_func, n, 0);

    /* 4) Place interleaved data + EC bits in zig-zag order */
    bit_pos = 0;
    up = 1;
    col = n - 1;
    while (col > 0) {
        int r;
        if (col == 6)
            col--;
        for (i = 0; i < n; i++) {
            int sub;
            r = up ? (n - 1 - i) : i;
            for (sub = 0; sub < 2; sub++) {
                int x = col - sub;
                int idx = r * n + x;
                if (!is_func[idx]) {
                    uint8_t bit = 0;
                    int byte_i = bit_pos >> 3;
                    if (byte_i < (int)sp->total_cw)
                        bit = (uint8_t)((stream[byte_i] >> (7 - (bit_pos & 7))) & 1u);
                    base_mod[idx] = bit;
                    bit_pos++;
                }
            }
        }
        up = !up;
        col -= 2;
    }

    /* 5) Evaluate all 8 masks and pick minimum penalty */
    for (int m = 0; m < 8; m++) {
        int pen;
        int r, c;
        memcpy(cand, base_mod, (size_t)(n * n));
        for (r = 0; r < n; r++) {
            for (c = 0; c < n; c++) {
                int idx = r * n + c;
                if (!is_func[idx] && mask_bit(m, r, c))
                    cand[idx] ^= 1u;
            }
        }
        write_format(cand, is_func, n, m);
        pen = eval_penalty(cand, n);
        if (pen < best_pen) {
            best_pen = pen;
            best_mask = m;
            memcpy(out->mod, cand, (size_t)(n * n));
        }
    }

    out->version = ver;
    out->size = n;
    (void)best_mask;
    return ver;
}
