/* iDrive ring events to DOOM keys. GPL-2, like the engine in ../engine. */

#include "cic_input.h"

#include "cic_os.h"
#include "doomkeys.h"
#include "doomdef.h"
#include "doomstat.h"

extern int messageToPrint;
extern boolean messageNeedsInput;

enum { K_FIRE, K_USE, K_UP, K_DOWN, K_LEFT, K_RIGHT, K_STEP_L, K_STEP_R, K_COUNT };

#define HOLD_MS 60  /* a key must be seen by at least one 28 ms game tic */
#define TAPS    64
#define CLICK   280 /* mouse units per knob click, about 12 degrees */

static const unsigned char kHeldKey[K_COUNT] = {
    KEY_FIRE, KEY_USE, KEY_UPARROW, KEY_DOWNARROW, KEY_LEFTARROW, KEY_RIGHTARROW, KEY_STRAFE_L, KEY_STRAFE_R};

static struct {
    int want, sent, again;
    uint32_t since;
} g_key[K_COUNT];

static unsigned char g_taps[TAPS];
static unsigned g_tap_r, g_tap_w; /* even step = down, odd step = up */
static int g_tap_down;
static int g_turn;

static void tap(unsigned char key) {
    if (g_tap_w - g_tap_r < TAPS)
        g_taps[g_tap_w++ % TAPS] = key;
}

static void hold(int k, int down) {
    if (down && g_key[k].sent && !g_key[k].want)
        g_key[k].again = 1; /* pressed again before the release went out */
    g_key[k].want = down;
}

static void release_all(void) {
    int k;
    for (k = 0; k < K_COUNT; k++) {
        g_key[k].want = 0;
        g_key[k].again = 0;
    }
}

static int in_menu(void) {
    return menuactive || messageToPrint;
}

/* The direction the joystick is held in, 0 = centre. HmiMain (CMainMenuCCSController::
 * onCCSPushButton) reads it from the field the ring carries in "delta" and looks at neither the
 * sensor nor the pressed field. The emulator repeats the old direction in its release event. */
static uint32_t tilt_dir(const cap_zbe_entry_t *ev) {
    static uint32_t held;
    uint32_t dir = (uint32_t)ev->delta & 15u;

    if ((ev->packed >> 24) == 0 && dir == held)
        dir = 0;
    held = dir;
    return dir;
}

static void on_tilt(uint32_t dir, int strafe) {
    if (dir && in_menu()) {
        if (dir & CAP_ZBE_TILT_UP) tap(KEY_UPARROW);
        if (dir & CAP_ZBE_TILT_DOWN) tap(KEY_DOWNARROW);
        if (dir & CAP_ZBE_TILT_LEFT) tap(KEY_LEFTARROW);
        if (dir & CAP_ZBE_TILT_RIGHT) tap(KEY_RIGHTARROW);
        return;
    }
    /* the event holds the whole state of the joystick, so a lost release cannot get stuck */
    hold(K_UP, (dir & CAP_ZBE_TILT_UP) != 0);
    hold(K_DOWN, (dir & CAP_ZBE_TILT_DOWN) != 0);
    hold(K_LEFT, !strafe && (dir & CAP_ZBE_TILT_LEFT));
    hold(K_RIGHT, !strafe && (dir & CAP_ZBE_TILT_RIGHT));
    hold(K_STEP_L, strafe && (dir & CAP_ZBE_TILT_LEFT));
    hold(K_STEP_R, strafe && (dir & CAP_ZBE_TILT_RIGHT));
}

static void on_knob(int down) {
    if (!down) {
        hold(K_FIRE, 0);
        hold(K_USE, 0);
    } else if (messageToPrint) {
        tap(messageNeedsInput ? 'y' : KEY_ENTER);
    } else if (menuactive) {
        tap(KEY_ENTER);
    } else {
        hold(K_FIRE, 1);
        /* "use" restarts the level after dying */
        if (gamestate == GS_LEVEL && players[consoleplayer].playerstate == PST_DEAD)
            hold(K_USE, 1);
    }
}

/* Returns 1 when the player wants to leave. */
static int on_central(uint32_t sensor, int down) {
    int playing = !in_menu() && gamestate == GS_LEVEL;

    if (sensor == CAP_ZBE_KEY_OPTION && !in_menu()) {
        hold(K_USE, down);
        return 0;
    }
    if (!down) {
        hold(K_USE, 0);
        return 0;
    }
    switch (sensor) {
    case CAP_ZBE_KEY_OPTION:
        tap(KEY_ESCAPE);
        break;
    case CAP_ZBE_KEY_BACK:
        tap(messageToPrint ? 'n' : menuactive ? KEY_BACKSPACE : KEY_ESCAPE);
        break;
    case CAP_ZBE_KEY_RADIO:
        if (playing) tap(KEY_PREV_WEAPON);
        break;
    case CAP_ZBE_KEY_CD:
        if (playing) tap(KEY_NEXT_WEAPON);
        break;
    case CAP_ZBE_KEY_NAV:
        if (playing) tap(KEY_TAB);
        break;
    case CAP_ZBE_KEY_MENU:
    case CAP_ZBE_KEY_TEL:
        return 1;
    default:
        break;
    }
    return 0;
}

int input_poll(int strafe) {
    cap_zbe_entry_t ev;
    int rc;

    while ((rc = os_zbe_next(&ev)) != 0) {
        uint32_t kind = ev.packed & 0xFFu;
        uint32_t cluster = (ev.packed >> 8) & 0xFFu;
        uint32_t sensor = (ev.packed >> 16) & 0xFFu;
        int down = ((ev.packed >> 24) & 0xFFu) == 1u;

        if (rc < 0) {
            release_all();
        } else if (kind == CAP_ZBE_KIND_ROT) {
            int n = ev.delta < 0 ? -ev.delta : ev.delta;
            int cw = sensor != CAP_ZBE_ROT_CCW;
            if (n < 1) n = 1;
            if (n > 12) n = 12;
            if (!in_menu())
                g_turn += (cw ? n : -n) * CLICK;
            else
                while (n-- > 0)
                    tap(cw ? KEY_DOWNARROW : KEY_UPARROW);
        } else if (kind != CAP_ZBE_KIND_BTN) {
            continue;
        } else if (cluster == CAP_ZBE_CLUSTER_KNOB) {
            on_knob(down);
        } else if (cluster == CAP_ZBE_CLUSTER_TILT) {
            on_tilt(tilt_dir(&ev), strafe);
        } else if (cluster == CAP_ZBE_CLUSTER_CENTRAL && on_central(sensor, down)) {
            return 1;
        }
    }
    if (in_menu())
        release_all();
    return 0;
}

int input_next_key(uint32_t now, int *pressed, unsigned char *key) {
    int k;

    if (g_tap_r != g_tap_w) {
        *key = g_taps[g_tap_r % TAPS];
        g_tap_down = !g_tap_down;
        *pressed = g_tap_down;
        if (!g_tap_down)
            g_tap_r++;
        return 1;
    }
    for (k = 0; k < K_COUNT; k++) {
        if (g_key[k].want && !g_key[k].sent) {
            g_key[k].sent = 1;
            g_key[k].again = 0;
            g_key[k].since = now;
            *key = kHeldKey[k];
            *pressed = 1;
            return 1;
        }
        if (g_key[k].sent && (!g_key[k].want || g_key[k].again) && now - g_key[k].since >= HOLD_MS) {
            g_key[k].sent = 0;
            *key = kHeldKey[k];
            *pressed = 0;
            return 1;
        }
    }
    return 0;
}

/* Spreads a knob click over a few tics so the view glides instead of jumping. */
int input_next_turn(uint32_t now) {
    static uint32_t last;
    int step;

    if (in_menu() || gamestate != GS_LEVEL) {
        g_turn = 0;
        return 0;
    }
    if (g_turn == 0 || now - last < 28)
        return 0;
    last = now;
    step = g_turn / 3;
    if (g_turn < 60 && g_turn > -60)
        step = g_turn;
    g_turn -= step;
    return step;
}

int input_ui_event(void) {
    cap_zbe_entry_t ev;
    uint32_t kind, cluster, sensor;
    int rc = os_zbe_next(&ev);

    if (rc == 0)
        return UI_NONE;
    if (rc < 0)
        return UI_OTHER;
    kind = ev.packed & 0xFFu;
    cluster = (ev.packed >> 8) & 0xFFu;
    sensor = (ev.packed >> 16) & 0xFFu;
    if (kind == CAP_ZBE_KIND_ROT)
        return sensor == CAP_ZBE_ROT_CCW ? UI_PREV : UI_NEXT;
    if (kind != CAP_ZBE_KIND_BTN)
        return UI_OTHER;
    if (cluster == CAP_ZBE_CLUSTER_TILT) {
        uint32_t dir = tilt_dir(&ev);
        if (dir & CAP_ZBE_TILT_UP) return UI_PREV;
        if (dir & CAP_ZBE_TILT_DOWN) return UI_NEXT;
        if (dir & CAP_ZBE_TILT_LEFT) return UI_LEFT;
        if (dir & CAP_ZBE_TILT_RIGHT) return UI_RIGHT;
        return UI_OTHER;
    }
    if (((ev.packed >> 24) & 0xFFu) != 1u)
        return UI_OTHER;
    if (cluster == CAP_ZBE_CLUSTER_KNOB)
        return UI_PRESS;
    if (cluster == CAP_ZBE_CLUSTER_CENTRAL) {
        if (sensor == CAP_ZBE_KEY_BACK) return UI_BACK;
        if (sensor == CAP_ZBE_KEY_OPTION) return UI_OTHER;
        return UI_LEAVE;
    }
    return UI_OTHER;
}
