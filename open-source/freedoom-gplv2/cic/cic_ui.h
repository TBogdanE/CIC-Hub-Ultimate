#ifndef CIC_UI_H
#define CIC_UI_H

/* Freedoom start page in the native CIC menu style. Drawing only. */

#include <stdlib.h>
#include <string.h>
#include "cap_gf.h"
#include "qr_enc.h"

/* The shared helpers draw a letter as hundreds of one-pixel rectangles, each a driver call. Here
 * they draw into memory and the finished page goes to the screen as one picture. Without memory for
 * that they draw on the screen as usual. */
static uint32_t *g_page;
static int g_page_w, g_page_h;

static void ui_page_open(int w, int h) {
    if (!g_page)
        g_page = malloc((size_t)w * (size_t)h * 4u);
    g_page_w = w;
    g_page_h = h;
}

static void ui_page_free(void) {
    free(g_page);
    g_page = NULL;
}

static void ui_fill(gf_context_t cx, int x, int y, int w, int h, uint32_t argb) {
    int i;

    if (!g_page) {
        cap_fill_rect(cx, x, y, w, h, argb);
        return;
    }
    if (x < 0) { w += x; x = 0; }
    if (y < 0) { h += y; y = 0; }
    if (w > g_page_w - x) w = g_page_w - x;
    if (h > g_page_h - y) h = g_page_h - y;
    for (; h > 0; h--, y++) {
        uint32_t *row = g_page + y * g_page_w + x;
        for (i = 0; i < w; i++)
            row[i] = argb;
    }
}

static void ui_frame(gf_context_t cx, int x, int y, int w, int h, int t, uint32_t argb) {
    ui_fill(cx, x, y, w, t, argb);
    ui_fill(cx, x, y + h - t, w, t, argb);
    ui_fill(cx, x, y + t, t, h - 2 * t, argb);
    ui_fill(cx, x + w - t, y + t, t, h - 2 * t, argb);
}

#define cap_fill_rect  ui_fill
#define cap_frame_rect ui_frame
#include "cap_bmw.h"

#define UI_X        112
#define UI_LIST_W   560
#define UI_ROW_H    54
#define UI_ROWS_MAX 7

typedef struct {
    const char *label;
    const char *value; /* may be NULL */
} ui_row_t;

static void ui_controls(gf_context_t cx, int x, int strafe) {
    static const char *const kKeys[9][2] = {
        {"Tilt up / down", "Walk"},
        {"Tilt left / right", NULL},
        {"Turn knob", "Turn"},
        {"Press knob", "Fire"},
        {"OPTION", "Use, open doors"},
        {"RADIO / CD", "Change weapon"},
        {"NAV", "Map"},
        {"BACK", "Menu, save, load"},
        {"MENU", "Save and leave"},
    };
    int i;

    bmw_text(cx, x, 108, "Controls", &kCapSans30, BMW_TITLE, BMW_PANEL);
    bmw_separator(cx, x, 124, 1230 - x);
    for (i = 0; i < 9; i++) {
        const char *what = kKeys[i][1] ? kKeys[i][1] : (strafe ? "Step sideways" : "Turn");
        bmw_text(cx, x, 162 + i * 36, kKeys[i][0], &kCapSans30, BMW_TEXT, BMW_PANEL);
        bmw_text(cx, x + 236, 162 + i * 36, what, &kCapSans30, BMW_DIM, BMW_PANEL);
    }
}

static void ui_start(gf_context_t cx, int w, int h, const ui_row_t *rows, int n, int sel, int strafe) {
    int i;

    bmw_panel(cx, w, h, 66, "FREEDOOM", 1);
    for (i = 0; i < n; i++) {
        int y = 78 + i * UI_ROW_H;
        bmw_text(cx, UI_X + 18, y + 36, rows[i].label, &kCapSans40, BMW_TEXT, BMW_PANEL);
        if (rows[i].value)
            bmw_text_right(cx, UI_X + UI_LIST_W - 18, y + 34, rows[i].value, &kCapSans30, BMW_TITLE, BMW_PANEL);
    }
    bmw_select(cx, UI_X, 78 + sel * UI_ROW_H, UI_LIST_W, 48);
    ui_controls(cx, UI_X + UI_LIST_W + 50, strafe);
}

/* Repaints only what a selection move changes. */
static void ui_move_select(gf_context_t cx, int from, int to) {
    cap_frame_rect(cx, UI_X - 1, 77 + from * UI_ROW_H, UI_LIST_W + 2, 51, 4, BMW_PANEL);
    bmw_select(cx, UI_X, 78 + to * UI_ROW_H, UI_LIST_W, 48);
}

static void ui_licenses(gf_context_t cx, int w, int h) {
    static const char kSourceUrl[] =
        "https://github.com/TBogdanE/CIC-Hub-Ultimate/tree/main/open-source/freedoom-gplv2";
    qr_code_t qr;
    int tx = UI_X + 18;
    int sep_w = 815;

    bmw_panel(cx, w, h, 66, "FREEDOOM", 1);
    bmw_text(cx, tx, 118, "Open-Source Licenses & Source", &kCapSans40, BMW_TEXT, BMW_PANEL);
    bmw_separator(cx, tx, 138, sep_w);

    bmw_text(cx, tx, 174, "Engine: doomgeneric / Chocolate Doom (GNU GPLv2)", &kCapSans30, BMW_TEXT, BMW_PANEL);
    bmw_text(cx, tx, 208, "(C) 1993-1996 id Software, Inc. & Contributors", &kCapSans30, BMW_DIM, BMW_PANEL);
    bmw_text(cx, tx, 246, "Game data: Freedoom Phase 1 (BSD 3-Clause)", &kCapSans30, BMW_TEXT, BMW_PANEL);
    bmw_text(cx, tx, 280, "(C) 2001-2024 Freedoom Project Contributors", &kCapSans30, BMW_DIM, BMW_PANEL);
    bmw_text(cx, tx, 318, "NO WARRANTY (AS-IS). Full texts: LICENSE & COPYING", &kCapSans30, BMW_DIM, BMW_PANEL);
    bmw_text(cx, tx, 360, "GPLv2 Source Code (Free & Open Source):", &kCapSans30, BMW_TITLE, BMW_PANEL);
    bmw_text(cx, tx, 394, "github.com/TBogdanE/CIC-Hub-Ultimate", &kCapSans30, BMW_TEXT, BMW_PANEL);
    bmw_text(cx, tx, 440, "Scan QR for GPLv2 source  |  BACK/Press to return", &kCapSans30, BMW_DIM, BMW_PANEL);

    if (qr_encode_byte_m((const uint8_t *)kSourceUrl, (int)strlen(kSourceUrl), &qr) > 0) {
        int scale = 5;
        int quiet = 3;
        int box = (qr.size + quiet * 2) * scale;
        int qx = w - box - 46;
        int qy = 128;
        int r, c;

        ui_fill(cx, qx, qy, box, box, 0xFFFFFFFFu);
        for (r = 0; r < qr.size; r++) {
            for (c = 0; c < qr.size; c++) {
                if (qr.mod[r * qr.size + c]) {
                    ui_fill(cx,
                            qx + (c + quiet) * scale,
                            qy + (r + quiet) * scale,
                            scale, scale, 0xFF000000u);
                }
            }
        }
        bmw_text(cx, qx + 28, qy + box + 30, "GPLv2 Source QR", &kCapSans30, BMW_DIM, BMW_PANEL);
    }
}

/* Word-wrapped text, honours '\n'. */
static void ui_paragraph(gf_context_t cx, int x, int y, int w, int max_rows, const char *s) {
    char line[128];
    int row;

    for (row = 0; row < max_rows && *s; row++) {
        int n = 0, brk = 0;
        while (s[n] && s[n] != '\n' && n < (int)sizeof(line) - 1) {
            line[n] = s[n];
            line[n + 1] = '\0';
            if (bmw_text_width(line, &kCapSans30) > w)
                break;
            if (s[n] == ' ')
                brk = n;
            n++;
        }
        if (s[n] && s[n] != '\n' && brk)
            n = brk;
        line[n] = '\0';
        bmw_text(cx, x, y + row * 38, line, &kCapSans30, BMW_TEXT, BMW_PANEL);
        s += n;
        while (*s == ' ' || *s == '\n')
            s++;
    }
}

static void ui_message(gf_context_t cx, int w, int h, const char *title, const char *text, const char *hint) {
    bmw_panel(cx, w, h, 66, "FREEDOOM", 1);
    bmw_text(cx, UI_X + 18, 130, title, &kCapSans40, BMW_TEXT, BMW_PANEL);
    bmw_separator(cx, UI_X + 18, 154, 1230 - UI_X - 18);
    ui_paragraph(cx, UI_X + 18, 200, 1230 - UI_X - 18, 5, text);
    if (hint)
        bmw_text(cx, UI_X + 18, 436, hint, &kCapSans30, BMW_DIM, BMW_PANEL);
}

static void ui_copy_bar(gf_context_t cx, int pct) {
    bmw_progress(cx, UI_X + 18, 260, 1230 - UI_X - 18, 34, pct);
}

#endif
