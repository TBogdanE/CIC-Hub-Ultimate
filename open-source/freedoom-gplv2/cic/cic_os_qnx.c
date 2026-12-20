#include <dirent.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <time.h>
#include <unistd.h>

#include "cic_os.h"

extern int getprio(pid_t pid);
extern int setprio(pid_t pid, int prio);

static volatile sig_atomic_t g_stop;
static int g_fd = -1;
static const cap_zbe_shm_t *g_map;
static uint32_t g_read;

static void on_term(int sig) {
    (void)sig;
    g_stop = 1;
}

void os_init(void) {
    int prio;

    signal(SIGTERM, on_term);
    signal(SIGINT, on_term);

    /* stay below HmiMain and its watchdog threads */
    prio = getprio(0);
    if (prio > 2)
        setprio(0, prio - 1);

    g_fd = open(CAP_ZBE_SHM_PATH, O_RDONLY);
    if (g_fd >= 0) {
        void *p = mmap(NULL, sizeof(cap_zbe_shm_t), PROT_READ, MAP_SHARED, g_fd, 0);
        if (p != MAP_FAILED) {
            g_map = (const cap_zbe_shm_t *)p;
            if (g_map->magic == CAP_ZBE_MAGIC)
                g_read = g_map->write_idx;
        }
    }
}

void os_close(void) {
    if (g_map)
        munmap((void *)g_map, sizeof(cap_zbe_shm_t));
    g_map = NULL;
    if (g_fd >= 0)
        close(g_fd);
    g_fd = -1;
}

uint32_t os_ticks_ms(void) {
    struct timespec ts;
    static time_t base;

    clock_gettime(CLOCK_MONOTONIC, &ts);
    if (!base)
        base = ts.tv_sec;
    return (uint32_t)(ts.tv_sec - base) * 1000u + (uint32_t)ts.tv_nsec / 1000000u;
}

void os_sleep_ms(uint32_t ms) {
    usleep(ms * 1000u);
}

/* Also true when HmiMain closed the input ring or is gone: never stay behind without a screen. */
int os_stop_requested(void) {
    return g_stop || (g_map && !g_map->active) || getppid() == 1;
}

/* exit() must not be able to leave the process behind, for example in a driver call. */
void os_exit_soon(void) {
    signal(SIGALRM, SIG_DFL);
    alarm(5);
}

/* On Neutrino the size of /proc is the amount of free memory. */
uint32_t os_free_ram(void) {
    struct stat st;

    if (stat("/proc", &st) != 0 || st.st_size <= 0 || st.st_size > 0x10000000)
        return 0;
    return (uint32_t)st.st_size;
}

int os_zbe_next(cap_zbe_entry_t *ev) {
    uint32_t w;

    if (!g_map || g_map->magic != CAP_ZBE_MAGIC)
        return 0;
    w = g_map->write_idx;
    if (w == g_read)
        return 0;
    if (w - g_read > CAP_ZBE_RING_CAP) {
        g_read = w;
        return -1;
    }
    *ev = g_map->ring[g_read % CAP_ZBE_RING_CAP];
    g_read++;
    return 1;
}

int os_usb_root(int n, char *path, int size) {
    static const char *const kDirs[2][2] = {{"/fs", "usb"}, {"/mnt", "umass"}};
    int d;

    for (d = 0; d < 2; d++) {
        struct dirent *e;
        DIR *dir = opendir(kDirs[d][0]);
        if (!dir)
            continue;
        while ((e = readdir(dir)) != NULL) {
            if (strncmp(e->d_name, kDirs[d][1], strlen(kDirs[d][1])) != 0)
                continue;
            if (n-- == 0) {
                snprintf(path, (size_t)size, "%s/%s", kDirs[d][0], e->d_name);
                closedir(dir);
                return 1;
            }
        }
        closedir(dir);
    }
    return 0;
}

uint32_t os_disk_free_kb(const char *path) {
    struct statvfs v;

    if (statvfs(path, &v) != 0 || v.f_frsize == 0)
        return 0xFFFFFFFFu;
    return (uint32_t)((uint64_t)v.f_bavail * (uint64_t)v.f_frsize / 1024u);
}

int os_sync(FILE *f) {
    return fsync(fileno(f));
}
