#ifndef CIC_INPUT_H
#define CIC_INPUT_H

#include <stdint.h>

#define KEY_PREV_WEAPON '['
#define KEY_NEXT_WEAPON ']'

/* Start page and message screens: one event at a time. */
enum { UI_NONE, UI_PRESS, UI_BACK, UI_LEAVE, UI_PREV, UI_NEXT, UI_LEFT, UI_RIGHT, UI_OTHER };
int input_ui_event(void);

/* In the game. input_poll returns 1 when MENU or TEL was pressed. */
int input_poll(int strafe);
int input_next_key(uint32_t now_ms, int *pressed, unsigned char *key);
int input_next_turn(uint32_t now_ms);

#endif
