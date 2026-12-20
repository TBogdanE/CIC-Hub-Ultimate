/*
 * Freedoom (GPLv2 engine) for CIC Custom Apps. GPL-2, like the engine in ../engine.
 *
 * argv[1] is the app folder on the HDD. Game data (WAD files) is stored in <app>/wad
 * or imported from FREEDOOM/DOOM on a USB stick. Settings and saved games stay in the
 * app folder as well. The picture is drawn on displayable 301 only and all input comes
 * from the rotary controller.
 */

#include <dirent.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>

#include "cap_gf.h"
#include "cic_os.h"
#include "cic_ui.h"
#include "cic_input.h"

#include "doomgeneric.h"
#include "doomdef.h"
#include "doomstat.h"
#include "m_misc.h"

#define APP_DIR_DEFAULT "/mnt/hbdebug/customapps/apps/04-freedoom"
#define FRAME_W   640
#define FRAME_H   200
/* The Carmine scaler needs a power of two stride. It also rounds the texture height up to a power
 * of two but divides the coordinates by the real height: with 200 rows the picture came out at
 * 200/256 of its height, with unused memory (a green band) below it. */
#define OFF_W     1024
#define OFF_H     256
#define CFG_VERSION 2
#define AUTO_SLOT 6    /* the DOOM menus show slots 0..5 */
#define MAX_WADS  7
#define MB        (1024u * 1024u)

#define GF_SURFACE_2D 2

extern int gf_surface_create(gf_surface_t *psurf, gf_dev_t dev, int w, int h, uint32_t format,
                             const void *lut, unsigned flags);
extern int gf_draw_image(gf_context_t ctx, const void *image, uint32_t format, unsigned stride,
                         int x, int y, unsigned w, unsigned h, unsigned flags);
extern int gf_draw_blitscaled(gf_context_t ctx, gf_surface_t ssurf, gf_surface_t dsurf,
                              int sx1, int sy1, int sx2, int sy2, int dx1, int dy1, int dx2, int dy2);
extern int gf_draw_finish(gf_context_t ctx);

/* engine state that has no header */
extern int mouseSensitivity, showMessages, screenblocks, usegamma, usemouse;
extern int joybspeed, key_prevweapon, key_nextweapon;
extern gameaction_t gameaction;
void G_SaveNow(int slot, char *description);

typedef struct {
    const char *file;
    const char *name;
} known_wad_t;

static const known_wad_t kWads[] = {
    {"doom.wad", "DOOM"},
    {"doom2.wad", "DOOM II"},
    {"tnt.wad", "TNT: Evilution"},
    {"plutonia.wad", "Plutonia"},
    {"doom1.wad", "DOOM Shareware"},
    {"freedoom1.wad", "Freedoom Phase 1"},
    {"freedoom2.wad", "Freedoom Phase 2"},
};
#define N_KNOWN ((int)(sizeof(kWads) / sizeof(kWads[0])))

typedef struct {
    int software;  /* 1 = scale on the CPU */
    int probing;   /* set while the first hardware frames are drawn */
    int strafe;    /* tilt left/right steps instead of turning */
    int sens, msgs, blocks, gamma;
    char wad[32];
} cfg_t;

static char g_dir[128];
static char g_save_dir[192];
static cfg_t g_cfg;
static cap_display_t g_disp;
static int g_disp_open;
static uint32_t g_format;
static gf_surface_t g_off;
static gf_context_t g_off_cx;
static uint32_t *g_big; /* software scaler output */
static int g_wads[MAX_WADS], g_n_wads;
static int g_ready;     /* engine finished starting */
static int g_leaving;
static uint32_t g_frames;

static void leave(int rc) __attribute__((noreturn));

/* ------------------------------------------------------------------ settings */

static void cfg_load(void) {
    char path[192], line[96];
    int version = 0;
    FILE *f;

    memset(&g_cfg, 0, sizeof(g_cfg));
    g_cfg.strafe = 1; /* the knob turns */
    g_cfg.sens = 5;
    g_cfg.msgs = 1;
    g_cfg.blocks = 10;
    snprintf(path, sizeof(path), "%s/doom.cfg", g_dir);
    f = fopen(path, "r");
    if (!f)
        return;
    while (fgets(line, sizeof(line), f)) {
        char *v = strchr(line, '=');
        int n;
        if (!v)
            continue;
        *v++ = '\0';
        v[strcspn(v, "\r\n")] = '\0';
        n = atoi(v);
        if (!strcmp(line, "version")) version = n;
        else if (!strcmp(line, "software")) g_cfg.software = n != 0;
        else if (!strcmp(line, "probing")) g_cfg.probing = n != 0;
        else if (!strcmp(line, "strafe")) g_cfg.strafe = n != 0;
        else if (!strcmp(line, "sens") && n >= 0 && n <= 9) g_cfg.sens = n;
        else if (!strcmp(line, "msgs")) g_cfg.msgs = n != 0;
        else if (!strcmp(line, "blocks") && n >= 3 && n <= 11) g_cfg.blocks = n;
        else if (!strcmp(line, "gamma") && n >= 0 && n <= 4) g_cfg.gamma = n;
        else if (!strcmp(line, "wad")) snprintf(g_cfg.wad, sizeof(g_cfg.wad), "%.31s", v);
    }
    fclose(f);
    if (version < CFG_VERSION) { /* chosen while the fast picture and the joystick were broken */
        g_cfg.software = 0;
        g_cfg.strafe = 1;
    }
}

static void cfg_save(void) {
    char path[192], tmp[200];
    FILE *f;

    snprintf(path, sizeof(path), "%s/doom.cfg", g_dir);
    snprintf(tmp, sizeof(tmp), "%s.new", path);
    f = fopen(tmp, "w");
    if (!f)
        return;
    fprintf(f, "version=%d\nsoftware=%d\nprobing=%d\nstrafe=%d\nsens=%d\nmsgs=%d\nblocks=%d\ngamma=%d\nwad=%s\n",
            CFG_VERSION, g_cfg.software, g_cfg.probing, g_cfg.strafe, g_cfg.sens, g_cfg.msgs, g_cfg.blocks,
            g_cfg.gamma, g_cfg.wad);
    fflush(f);
    os_sync(f);
    fclose(f);
    remove(path);
    rename(tmp, path);
}

/* ------------------------------------------------------------------ display */

static void display_close(void) {
    if (!g_disp_open)
        return;
    g_disp_open = 0;
    if (g_off) {
        gf_surface_free(g_off);
        g_off = NULL;
    }
    cap_display_close(&g_disp);
}

static int display_open(void) {
    cap_gf_surface_info_t si;

    if (cap_display_open(&g_disp, 301) != 0)
        return -1;
    g_disp_open = 1;
    memset(&si, 0, sizeof(si));
    gf_surface_get_info(g_disp.surfs[0], &si);
    g_format = si.format;
    ui_page_open(g_disp.surf_w, g_disp.surf_h);
    return 0;
}

static void page_to_screen(gf_context_t cx) {
    int y;

    for (y = 0; y < g_page_h; y += 64) {
        int rows = g_page_h - y < 64 ? g_page_h - y : 64;
        gf_draw_image(cx, g_page + y * g_page_w, g_format, (unsigned)g_page_w * 4u, 0, y,
                      (unsigned)g_page_w, (unsigned)rows, 0);
    }
}

/* Paint on every buffer, show, and paint the one that only appears after the first flip. */
#define PAINT(stmt)                                          \
    do {                                                     \
        int pass_, i_, done_ = 0;                            \
        if (g_page) {                                        \
            gf_context_t cx = NULL;                          \
            (void)cx;                                        \
            stmt;                                            \
        }                                                    \
        for (pass_ = 0; pass_ < 2; pass_++) {                \
            for (i_ = done_; i_ < g_disp.n_surfs; i_++) {    \
                gf_context_t cx = g_disp.ctxs[i_];           \
                if (gf_draw_begin(cx) != 0)                  \
                    continue;                                \
                if (g_page)                                  \
                    page_to_screen(cx);                      \
                else                                         \
                    stmt;                                    \
                gf_draw_finish(cx);                          \
                gf_draw_end(cx);                             \
            }                                                \
            done_ = g_disp.n_surfs;                          \
            cap_display_show(&g_disp);                       \
            if (g_disp.n_surfs == done_)                     \
                break;                                       \
        }                                                    \
    } while (0)

static int hw_setup(void) {
    if (g_off)
        return 0;
    if (gf_surface_create(&g_off, g_disp.dev, OFF_W, OFF_H, g_format, NULL, GF_SURFACE_2D) != 0 || !g_off) {
        g_off = NULL;
        return -1;
    }
    if (gf_context_create(&g_off_cx) != 0 || !g_off_cx || gf_context_set_surface(g_off_cx, g_off) != 0) {
        gf_surface_free(g_off);
        g_off = NULL;
        return -1;
    }
    return 0;
}

/* The buffer that is shown next, or -1 when it is not known and all of them must be painted. */
static int back_buffer(void) {
    int32_t vfb[3] = {-1, -1, -1};
    int i;

    if (lmgrGetVfb(g_disp.cid, vfb) != 0)
        return -1;
    for (i = 0; i < g_disp.n_surfs; i++) {
        if (g_disp.sids[i] == vfb[0])
            return i;
    }
    return cap_display_collect_vfb(&g_disp) == 1 ? g_disp.n_surfs - 1 : -1;
}

static int hw_frame(const uint32_t *px, int only) {
    int i, rc;

    if (hw_setup() != 0 || gf_draw_begin(g_off_cx) != 0)
        return -1;
    rc = gf_draw_image(g_off_cx, px, g_format, FRAME_W * 4, 0, 0, FRAME_W, FRAME_H, 0);
    gf_draw_flush(g_off_cx);
    gf_draw_end(g_off_cx);
    if (rc != 0)
        return -1;
    for (i = 0; i < g_disp.n_surfs; i++) {
        if (only >= 0 && i != only)
            continue;
        if (gf_draw_begin(g_disp.ctxs[i]) != 0)
            return -1;
        rc |= gf_draw_blitscaled(g_disp.ctxs[i], g_off, g_disp.surfs[i],
                                 0, 0, FRAME_W - 1, FRAME_H - 1,
                                 0, 0, g_disp.surf_w - 1, g_disp.surf_h - 1);
        gf_draw_finish(g_disp.ctxs[i]); /* the offscreen copy is overwritten by the next frame */
        gf_draw_end(g_disp.ctxs[i]);
    }
    return rc;
}

/* 640x200 to 1280x480: double the columns, repeat rows 2 or 3 times. */
static int sw_scale(gf_context_t cx, const uint32_t *px) {
    int w = g_disp.surf_w, h = g_disp.surf_h, y, x, rc = 0;

    if (w != FRAME_W * 2)
        return -1;
    if (!g_big) {
        g_big = malloc((size_t)w * 4u * 8u);
        if (!g_big)
            return -1;
    }
    for (y = 0; y < h; y += 8) {
        int r, rows = h - y < 8 ? h - y : 8, prev = -1;
        for (r = 0; r < rows; r++) {
            int sy = (y + r) * FRAME_H / h;
            uint32_t *out = g_big + r * w;
            if (sy == prev) {
                memcpy(out, out - w, (size_t)w * 4u);
            } else {
                const uint32_t *in = px + sy * FRAME_W;
                for (x = 0; x < FRAME_W; x++) {
                    out[0] = in[x];
                    out[1] = in[x];
                    out += 2;
                }
            }
            prev = sy;
        }
        rc |= gf_draw_image(cx, g_big, g_format, (unsigned)w * 4u, 0, y, (unsigned)w, (unsigned)rows, 0);
    }
    return rc;
}

/* gf_draw_begin locks the whole device: only one context at a time may be between begin and end,
 * a second one is refused and keeps its old picture. */
static int sw_frame(const uint32_t *px, int only) {
    int i, rc = 0;

    for (i = 0; i < g_disp.n_surfs; i++) {
        if (only >= 0 && i != only)
            continue;
        if (gf_draw_begin(g_disp.ctxs[i]) != 0) {
            rc = -1;
            continue;
        }
        rc |= sw_scale(g_disp.ctxs[i], px);
        gf_draw_finish(g_disp.ctxs[i]);
        gf_draw_end(g_disp.ctxs[i]);
    }
    return rc;
}

void DG_DrawFrame(void) {
    int rc = -1, only;

    if (!g_disp_open || g_leaving)
        return;
    only = back_buffer();
    if (!g_cfg.software) {
        if (g_frames == 0) {
            /* if the scaler hangs the chip, the next start falls back to software */
            g_cfg.probing = 1;
            cfg_save();
        }
        rc = hw_frame(DG_ScreenBuffer, only);
        if (rc != 0) {
            printf("doom: hardware scaling failed (%d), using software\n", rc);
            g_cfg.software = 1;
        }
    }
    if (rc != 0 && sw_frame(DG_ScreenBuffer, only) != 0 && g_frames < 3)
        printf("doom: the picture could not be drawn\n");
    cap_display_show(&g_disp);
    g_frames++;
    if (g_frames == 30 && g_cfg.probing) {
        g_cfg.probing = 0;
        cfg_save();
    }
    if (g_frames % 350 == 0) {
        static uint32_t last;
        uint32_t now = os_ticks_ms();
        if (last && now > last) {
            printf("doom: %u fps, renderer %s\n", (unsigned)(350000u / (now - last)),
                   g_cfg.software ? "software" : "hardware");
            fflush(stdout);
        }
        last = now;
    }
}

/* ------------------------------------------------------------------ leaving */

static void leave(int rc) {
    os_exit_soon();
    display_close();
    os_close();
    fflush(stdout);
    exit(rc);
}

static void exit_cleanup(void) {
    if (!g_disp_open)
        return;
    os_exit_soon();
    display_close();
    os_close();
}

void DG_Quit(void) {
    g_leaving = 1;
    g_cfg.sens = mouseSensitivity;
    g_cfg.msgs = showMessages;
    g_cfg.blocks = screenblocks;
    g_cfg.gamma = usegamma;
    g_cfg.probing = 0;
    cfg_save();
    leave(0);
}

/* Called by the input code for MENU, TEL and SIGTERM. */
static void leave_with_autosave(void) {
    g_leaving = 1;
    if (g_ready && usergame && !demoplayback && gamestate == GS_LEVEL && gameaction == ga_nothing &&
        players[consoleplayer].playerstate == PST_LIVE)
        G_SaveNow(AUTO_SLOT, "AUTOSAVE");
    DG_Quit();
}

void DG_Fatal(const char *message) {
    char text[512];
    int c;

    printf("doom: fatal: %s\n", message);
    if (g_leaving || !g_disp_open)
        leave(1);
    g_leaving = 1;
    snprintf(text, sizeof(text), "%s", message);
    PAINT(ui_message(cx, g_disp.surf_w, g_disp.surf_h, "The game had to stop", text,
                     "Press the knob to leave"));
    while (!os_stop_requested()) {
        c = input_ui_event();
        if (c == UI_PRESS || c == UI_BACK || c == UI_LEAVE)
            break;
        if (c == UI_NONE)
            os_sleep_ms(25);
    }
    leave(1);
}

/* ------------------------------------------------------------------ remaining engine hooks */

int DG_GetKey(int *pressed, unsigned char *key) {
    if (os_stop_requested() || input_poll(g_cfg.strafe) != 0)
        leave_with_autosave();
    return input_next_key(os_ticks_ms(), pressed, key);
}

int DG_GetTurn(void) {
    return input_next_turn(os_ticks_ms());
}

void DG_Init(void) {
}

void DG_SleepMs(uint32_t ms) {
    os_sleep_ms(ms);
}

uint32_t DG_GetTicksMs(void) {
    return os_ticks_ms();
}

void DG_SetWindowTitle(const char *title) {
    (void)title;
}

const char *DG_SaveDir(void) {
    return g_save_dir;
}

/* ------------------------------------------------------------------ game data */

static int known_wad(const char *name) {
    int i;
    for (i = 0; i < N_KNOWN; i++) {
        if (!strcasecmp(name, kWads[i].file))
            return i;
    }
    return -1;
}

static uint32_t rd32(const unsigned char *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

/* Size of a plausible main WAD, 0 when the file is damaged or something else. */
static uint32_t wad_size(const char *path, unsigned char hdr[12]) {
    FILE *f = fopen(path, "rb");
    uint32_t size = 0, lumps, dir;
    long end;

    if (!f)
        return 0;
    if (fread(hdr, 1, 12, f) == 12 && memcmp(hdr, "IWAD", 4) == 0 && fseek(f, 0, SEEK_END) == 0 &&
        (end = ftell(f)) > 12) {
        lumps = rd32(hdr + 4);
        dir = rd32(hdr + 8);
        if (lumps > 0 && lumps < 65536u && dir >= 12u && dir <= (uint32_t)end &&
            lumps * 16u <= (uint32_t)end - dir)
            size = (uint32_t)end;
    }
    fclose(f);
    return size;
}

static void scan_wads(void) {
    int i;
    unsigned char hdr[12];

    g_n_wads = 0;
    for (i = 0; i < N_KNOWN && g_n_wads < MAX_WADS; i++) {
        char path[192];
        snprintf(path, sizeof(path), "%s/wad/%s", g_dir, kWads[i].file);
        if (wad_size(path, hdr) != 0)
            g_wads[g_n_wads++] = i;
    }
}

/* Copies one WAD next to its final name and renames it once it is complete. */
static const char *copy_wad(const char *src, int which, uint32_t size) {
    static unsigned char buf[65536];
    unsigned char hdr[12];
    char dst[192], tmp[200], text[160];
    const char *err = NULL;
    uint32_t done = 0, kb;
    int shown = -1;
    FILE *in, *out;

    snprintf(dst, sizeof(dst), "%s/wad/%s", g_dir, kWads[which].file);
    snprintf(tmp, sizeof(tmp), "%s.new", dst);
    kb = os_disk_free_kb(g_dir);
    if (kb != 0xFFFFFFFFu && kb < size / 1024u + 4096u)
        return "There is not enough free space on the hard disk.";
    in = fopen(src, "rb");
    if (!in)
        return "The game file on the USB stick cannot be read.";
    out = fopen(tmp, "wb");
    if (!out) {
        fclose(in);
        return "The hard disk cannot be written.";
    }
    snprintf(text, sizeof(text), "Copying %s to the hard disk. Keep the USB stick in.", kWads[which].name);
    PAINT(ui_message(cx, g_disp.surf_w, g_disp.surf_h, "Preparing the game", text, NULL));
    while (done < size) {
        uint32_t want = size - done < sizeof(buf) ? size - done : (uint32_t)sizeof(buf);
        int pct;
        if (os_stop_requested()) {
            err = "Stopped.";
            break;
        }
        if (fread(buf, 1, want, in) != want) {
            err = "The USB stick was removed or is damaged.";
            break;
        }
        if (fwrite(buf, 1, want, out) != want) {
            err = "The hard disk cannot be written.";
            break;
        }
        done += want;
        pct = (int)(done / (size / 100u + 1u));
        if (pct != shown) {
            shown = pct;
            PAINT(ui_copy_bar(cx, pct));
        }
    }
    fclose(in);
    if (!err && (fflush(out) != 0 || os_sync(out) != 0))
        err = "The hard disk cannot be written.";
    fclose(out);
    if (!err && wad_size(tmp, hdr) != size)
        err = "The copy on the hard disk is damaged.";
    if (err) {
        remove(tmp);
        return err;
    }
    remove(dst);
    return rename(tmp, dst) == 0 ? NULL : "The hard disk cannot be written.";
}

/* Copies new or changed WADs from <stick>/FREEDOOM or <stick>/DOOM. Returns an error text or NULL. */
static const char *import_wads(void) {
    static const char *const kUsbDirs[2] = {"FREEDOOM", "DOOM"};
    char root[64], dir[96], src[400], dst[192];
    const char *err = NULL;
    int n, di;

    for (n = 0; !err && os_usb_root(n, root, sizeof(root)); n++) {
        for (di = 0; !err && di < 2; di++) {
            struct dirent *e;
            DIR *d;
            snprintf(dir, sizeof(dir), "%s/%s", root, kUsbDirs[di]);
            d = opendir(dir);
            if (!d)
                continue;
            while (!err && (e = readdir(d)) != NULL) {
                unsigned char a[12], b[12];
                uint32_t size;
                int which = known_wad(e->d_name);
                if (which < 0)
                    continue;
                snprintf(src, sizeof(src), "%s/%s", dir, e->d_name);
                snprintf(dst, sizeof(dst), "%s/wad/%s", g_dir, kWads[which].file);
                size = wad_size(src, a);
                if (size == 0) {
                    err = "The game file on the USB stick is damaged.";
                    break;
                }
                if (wad_size(dst, b) == size && memcmp(a, b, 12) == 0)
                    continue;
                err = copy_wad(src, which, size);
            }
            closedir(d);
        }
    }
    return err;
}

/* Returns once at least one game is on the hard disk. */
static void wait_for_wads(void) {
    for (;;) {
        const char *err = import_wads();
        uint32_t last = os_ticks_ms();
        int c = UI_NONE;

        scan_wads();
        if (g_n_wads > 0 && !err)
            return;
        if (err)
            PAINT(ui_message(cx, g_disp.surf_w, g_disp.surf_h, "The game files were not copied", err,
                             g_n_wads > 0 ? "Press the knob to continue" : "Press the knob to try again"));
        else
            PAINT(ui_message(cx, g_disp.surf_w, g_disp.surf_h, "Insert the USB stick",
                             "The game files are not on the hard disk yet. Insert the USB stick "
                             "that has the FREEDOOM folder with a WAD file in it, for example "
                             "freedoom1.wad.",
                             "BACK leaves"));
        while (c != UI_PRESS) {
            c = input_ui_event();
            if (c == UI_BACK || c == UI_LEAVE || os_stop_requested())
                leave(0);
            if (c == UI_NONE) {
                char root[64];
                os_sleep_ms(25);
                if (!err && os_ticks_ms() - last > 2000u) {
                    last = os_ticks_ms();
                    if (os_usb_root(0, root, sizeof(root)) && import_wads() == NULL) {
                        scan_wads();
                        if (g_n_wads > 0)
                            return;
                    }
                }
            }
        }
        if (g_n_wads > 0)
            return;
    }
}

/* ------------------------------------------------------------------ start page */

static void set_save_dir(int which) {
    char name[32];
    snprintf(name, sizeof(name), "%s", kWads[which].file);
    name[strlen(name) - 4] = '\0';
    snprintf(g_save_dir, sizeof(g_save_dir), "%s/save/%s/", g_dir, name);
}

static int has_autosave(void) {
    char path[224];
    snprintf(path, sizeof(path), "%sdoomsav%d.dsg", g_save_dir, AUTO_SLOT);
    return access(path, R_OK) == 0;
}

/* Returns the chosen WAD; *resume tells whether to load the automatic save. */
static int start_page(int *resume) {
    enum { R_RESUME, R_START, R_GAME, R_TILT, R_PICTURE, R_LICENSES, R_EXIT };
    int cur = 0, sel = 0, i, full = 1, shown_sel = 0;

    for (i = 0; i < g_n_wads; i++) {
        if (!strcmp(g_cfg.wad, kWads[g_wads[i]].file))
            cur = i;
    }
    for (;;) {
        ui_row_t rows[UI_ROWS_MAX];
        int ids[UI_ROWS_MAX], n = 0, c;

        set_save_dir(g_wads[cur]);
        memset(rows, 0, sizeof(rows));
        if (has_autosave()) {
            rows[n].label = "Continue";
            rows[n].value = "saved game";
            ids[n++] = R_RESUME;
        }
        rows[n].label = "Start";
        ids[n++] = R_START;
        rows[n].label = "Game";
        rows[n].value = kWads[g_wads[cur]].name;
        ids[n++] = R_GAME;
        rows[n].label = "Tilt left/right";
        rows[n].value = g_cfg.strafe ? "Step sideways" : "Turn";
        ids[n++] = R_TILT;
        rows[n].label = "Picture";
        rows[n].value = g_cfg.software ? "Compatible" : "Fast";
        ids[n++] = R_PICTURE;
        rows[n].label = "Licenses & Source";
        rows[n].value = "GPLv2 / QR";
        ids[n++] = R_LICENSES;
        rows[n].label = "Exit";
        ids[n++] = R_EXIT;
        if (sel >= n)
            sel = n - 1;
        if (full)
            PAINT(ui_start(cx, g_disp.surf_w, g_disp.surf_h, rows, n, sel, g_cfg.strafe));
        else if (shown_sel != sel)
            PAINT(ui_move_select(cx, shown_sel, sel));
        shown_sel = sel;
        full = 0;

        while ((c = input_ui_event()) == UI_NONE || c == UI_OTHER) {
            if (os_stop_requested())
                leave(0);
            if (c == UI_NONE)
                os_sleep_ms(20);
        }
        if (c == UI_BACK || c == UI_LEAVE) {
            cfg_save();
            leave(0);
        }
        if (c == UI_PREV || c == UI_NEXT) {
            sel = (sel + (c == UI_PREV ? n - 1 : 1)) % n;
            continue;
        }
        /* the rest is a press or a tilt to the side on the selected row */
        switch (ids[sel]) {
        case R_RESUME:
        case R_START:
            if (c == UI_PRESS) {
                *resume = ids[sel] == R_RESUME;
                snprintf(g_cfg.wad, sizeof(g_cfg.wad), "%s", kWads[g_wads[cur]].file);
                cfg_save();
                return g_wads[cur];
            }
            break;
        case R_GAME:
            cur = (cur + (c == UI_LEFT ? g_n_wads - 1 : 1)) % g_n_wads;
            set_save_dir(g_wads[cur]);
            /* stay on this row when "Continue" appears or goes away above it */
            sel = has_autosave() ? 2 : 1;
            full = 1;
            break;
        case R_TILT:
            g_cfg.strafe = !g_cfg.strafe;
            full = 1;
            break;
        case R_PICTURE:
            g_cfg.software = !g_cfg.software;
            full = 1;
            break;
        case R_LICENSES:
            if (c == UI_PRESS) {
                int lc = UI_NONE;
                PAINT(ui_licenses(cx, g_disp.surf_w, g_disp.surf_h));
                while (lc != UI_PRESS && lc != UI_BACK) {
                    if (os_stop_requested())
                        leave(0);
                    lc = input_ui_event();
                    if (lc == UI_LEAVE) {
                        cfg_save();
                        leave(0);
                    }
                    if (lc == UI_NONE)
                        os_sleep_ms(20);
                }
                full = 1;
            }
            break;
        case R_EXIT:
            if (c == UI_PRESS) {
                cfg_save();
                leave(0);
            }
            break;
        default:
            break;
        }
    }
}

/* ------------------------------------------------------------------ main */

int main(int argc, char **argv) {
    static char wad_path[192], mb[8], slot[8];
    static char a_doom[] = "doom", a_iwad[] = "-iwad", a_mb[] = "-mb", a_load[] = "-loadgame";
    static char *dargv[10];
    char path[192];
    uint32_t ram;
    unsigned zone = 6;
    int dargc = 0, which, resume = 0;

    snprintf(g_dir, sizeof(g_dir), "%s", argc >= 2 && argv[1][0] ? argv[1] : APP_DIR_DEFAULT);
    os_init();
    cfg_load();
    if (g_cfg.probing) {
        printf("doom: the last hardware start did not finish, using software scaling\n");
        g_cfg.probing = 0;
        g_cfg.software = 1;
        cfg_save();
    }
    if (display_open() != 0) {
        printf("doom: cannot open the display\n");
        os_close();
        return 1;
    }
    atexit(exit_cleanup); /* an exit() that does not come through leave() still gives the screen back */
    snprintf(path, sizeof(path), "%s/wad", g_dir);
    M_MakeDirectory(path);
    snprintf(path, sizeof(path), "%s/save", g_dir);
    M_MakeDirectory(path);

    wait_for_wads();
    which = start_page(&resume);

    PAINT(ui_message(cx, g_disp.surf_w, g_disp.surf_h, "Loading", kWads[which].name, NULL));
    ui_page_free(); /* the game needs the memory */
    ram = os_free_ram();
    if (ram) {
        zone = ram > 12u * MB ? 8 : ram > 10u * MB ? 6 : ram > 7u * MB ? 4 : 0;
        printf("doom: %u KB free, zone %u MB\n", (unsigned)(ram / 1024u), zone);
    }
    if (zone == 0)
        DG_Fatal("The headunit has too little free memory right now. Restart it and try again.");

    snprintf(wad_path, sizeof(wad_path), "%s/wad/%s", g_dir, kWads[which].file);
    snprintf(mb, sizeof(mb), "%u", zone);
    dargv[dargc++] = a_doom;
    dargv[dargc++] = a_iwad;
    dargv[dargc++] = wad_path;
    dargv[dargc++] = a_mb;
    dargv[dargc++] = mb;
    if (resume) {
        snprintf(slot, sizeof(slot), "%d", AUTO_SLOT);
        dargv[dargc++] = a_load;
        dargv[dargc++] = slot;
    }

    mouseSensitivity = g_cfg.sens;
    showMessages = g_cfg.msgs;
    screenblocks = g_cfg.blocks;
    usegamma = g_cfg.gamma;
    usemouse = 1;
    joybspeed = 31; /* always run */
    key_prevweapon = KEY_PREV_WEAPON;
    key_nextweapon = KEY_NEXT_WEAPON;

    doomgeneric_Create(dargc, dargv);
    g_ready = 1;
    for (;;)
        doomgeneric_Tick();
}
