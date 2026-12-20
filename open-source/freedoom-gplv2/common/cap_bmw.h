#ifndef CAP_BMW_H
#define CAP_BMW_H

/* Drawing helpers that follow the look of the stock CIC menus: charcoal panel, curved
 * metal edge on the left, gradient title bar, red-orange highlight, engraved separators.
 * Everything is drawn with gf_draw_rect; colours were sampled from emulator screenshots.
 * Integer maths only. */

#include <stdint.h>
#include "cap_gf.h"
#include "cap_sans.h"

#define BMW_PANEL      0xFF202020u
#define BMW_TEXT       0xFFFFFFFFu
#define BMW_TITLE      0xFFB0BCC0u
#define BMW_DIM        0xFF8A9296u
#define BMW_HI_LIGHT   0xFFFB652Du
#define BMW_HI         0xFFF73900u
#define BMW_HI_DARK    0xFFB62D00u
#define BMW_HDR_H      60
#define BMW_HDR_BG     0u /* pass as bg to blend text over the title bar */

static inline uint32_t bmw_mix(uint32_t a, uint32_t b, int num, int den) {
    int r0 = (int)((a >> 16) & 255), g0 = (int)((a >> 8) & 255), b0 = (int)(a & 255);
    int r1 = (int)((b >> 16) & 255), g1 = (int)((b >> 8) & 255), b1 = (int)(b & 255);
    r0 += (r1 - r0) * num / den;
    g0 += (g1 - g0) * num / den;
    b0 += (b1 - b0) * num / den;
    return 0xFF000000u | ((uint32_t)r0 << 16) | ((uint32_t)g0 << 8) | (uint32_t)b0;
}

static inline uint32_t bmw_hdr_row(int y) {
    if (y < 1) return 0xFF8A9296u;
    if (y < 6) return bmw_mix(0xFF697175u, 0xFF3D4141u, y - 1, 5);
    if (y < 24) return bmw_mix(0xFF3D4141u, 0xFF2D3131u, y - 6, 18);
    if (y < 54) return bmw_mix(0xFF2D3131u, 0xFF1C1F20u, y - 24, 30);
    if (y < 57) return 0xFF121212u;
    if (y < 59) return 0xFF3A3A3Au;
    return BMW_PANEL;
}

static inline int bmw_text_width(const char *s, const cap_font_t *f) {
    int w = 0;
    for (; *s; s++) {
        unsigned char ch = (unsigned char)*s;
        w += f->glyphs[(ch < 32 || ch > 126 ? '?' : ch) - 32].adv;
    }
    return w;
}

/* y is the baseline. Anti-aliased against a known flat bg (or the title bar gradient). */
static inline void bmw_text(gf_context_t cx, int x, int y, const char *s, const cap_font_t *f,
                            uint32_t fg, uint32_t bg) {
    for (; *s; s++) {
        unsigned char ch = (unsigned char)*s;
        const cap_glyph_t *g = &f->glyphs[(ch < 32 || ch > 126 ? '?' : ch) - 32];
        const uint8_t *row = f->bits + g->off;
        int stride = (g->w + 1) / 2, r;
        for (r = 0; r < g->h; r++, row += stride) {
            int py = y + g->yo + r, c = 0;
            uint32_t under = (bg == BMW_HDR_BG) ? bmw_hdr_row(py) : bg;
            while (c < g->w) {
                int a = (c & 1) ? (row[c / 2] & 15) : (row[c / 2] >> 4), start = c;
                do {
                    c++;
                } while (c < g->w && ((c & 1) ? (row[c / 2] & 15) : (row[c / 2] >> 4)) == a);
                if (a)
                    cap_fill_rect(cx, x + g->xo + start, py, c - start, 1, bmw_mix(under, fg, a, 15));
            }
        }
        x += g->adv;
    }
}

static inline void bmw_text_right(gf_context_t cx, int xr, int y, const char *s, const cap_font_t *f,
                                  uint32_t fg, uint32_t bg) {
    bmw_text(cx, xr - bmw_text_width(s, f), y, s, f, fg, bg);
}

/* Engraved separator, 4 px high. */
static inline void bmw_separator(gf_context_t cx, int x, int y, int w) {
    cap_fill_rect(cx, x, y, w, 2, 0xFF0E0E0Eu);
    cap_fill_rect(cx, x, y + 2, w, 1, 0xFF424242u);
    cap_fill_rect(cx, x, y + 3, w, 1, 0xFF2C2C2Cu);
}

/* Selection frame used by the stock lists. */
static inline void bmw_select(gf_context_t cx, int x, int y, int w, int h) {
    cap_frame_rect(cx, x - 1, y - 1, w + 2, h + 3, 1, 0xFF0E0E0Eu);
    cap_frame_rect(cx, x, y, w, h, 3, BMW_HI);
    cap_fill_rect(cx, x + 1, y, w - 2, 1, BMW_HI_LIGHT);
    cap_fill_rect(cx, x + 1, y + h - 1, w - 2, 1, BMW_HI_DARK);
}

/* x of the curved edge for a panel whose edge peaks at apex, x measured in 1/16 px. */
static inline int bmw_edge16(int apex, int y) {
    int d = y - 260;
    return apex * 16 - d * d * 16 / 1900;
}

/* Panel from its curved metal edge to the right border, with title bar.
 * shade != 0 also paints the area left of the edge. */
static inline void bmw_panel(gf_context_t cx, int w, int h, int apex, const char *title, int shade) {
    static const uint32_t kMetal[4] = {0xFFB4C4C6u, 0xFF84939Au, 0xFF758286u, 0xFF697175u};
    int y, i;
    for (y = 0; y < h; y++) {
        int e16 = bmw_edge16(apex, y), x = e16 >> 4, frac = e16 & 15;
        uint32_t body = (y < BMW_HDR_H) ? bmw_hdr_row(y) : BMW_PANEL;
        uint32_t left = 0xFF161616u;
        if (shade) {
            int d = y > 260 ? y - 260 : 260 - y;
            left = bmw_mix(0xFF3C3E40u, 0xFF1A1B1Cu, d > 260 ? 260 : d, 260);
            cap_fill_rect(cx, 0, y, x - 18, 1, left);
        }
        /* soft shadow just before the edge */
        for (i = 0; i < 3; i++)
            cap_fill_rect(cx, x - 18 + i * 6, y, 6, 1, bmw_mix(left, 0xFF0C0C0Cu, i + 1, 3));
        cap_fill_rect(cx, x, y, 1, 1, bmw_mix(kMetal[0], 0xFF0C0C0Cu, frac, 16));
        for (i = 0; i < 4; i++)
            cap_fill_rect(cx, x + 1 + i * 3, y, 3, 1, kMetal[i]);
        cap_fill_rect(cx, x + 13, y, 1, 1, bmw_mix(body, kMetal[3], frac, 16));
        cap_fill_rect(cx, x + 14, y, w - x - 14, 1, body);
    }
    bmw_text(cx, apex + 64, 40, title, &kCapSans36, BMW_TITLE, BMW_HDR_BG);
}

/* Recessed groove with a red-orange fill. */
static inline void bmw_progress(gf_context_t cx, int x, int y, int w, int h, int pct) {
    int iw = w - 6, ih = h - 6, fill, r;
    if (pct < 0) pct = 0;
    if (pct > 100) pct = 100;
    fill = iw * pct / 100;
    cap_frame_rect(cx, x, y, w, h, 1, 0xFF4A4E50u);
    cap_frame_rect(cx, x + 1, y + 1, w - 2, h - 2, 2, 0xFF0C0C0Cu);
    for (r = 0; r < ih; r++) {
        uint32_t c = (r < ih / 2) ? bmw_mix(BMW_HI_LIGHT, BMW_HI, r, ih / 2)
                                  : bmw_mix(BMW_HI, BMW_HI_DARK, r - ih / 2, ih - ih / 2);
        cap_fill_rect(cx, x + 3, y + 3 + r, fill, 1, c);
        cap_fill_rect(cx, x + 3 + fill, y + 3 + r, iw - fill, 1, bmw_mix(0xFF121212u, 0xFF1C1C1Cu, r, ih));
    }
}

#endif
