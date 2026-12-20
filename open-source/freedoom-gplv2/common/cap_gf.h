#ifndef CAP_GF_H
#define CAP_GF_H

#include <stdint.h>
#include <string.h>

typedef void *gf_dev_t;
typedef void *gf_display_t;
typedef void *gf_surface_t;
typedef void *gf_context_t;

typedef struct {
    uint32_t raw[16];
} cap_gf_dev_info_t;

typedef struct {
    uint32_t pad0;
    uint32_t pad1;
    uint16_t xres;
    uint16_t yres;
    uint32_t rest[13];
} cap_gf_display_info_t;

typedef struct {
    uint32_t sid;
    int32_t w;
    int32_t h;
    uint32_t format;
    uint32_t stride;
    uint32_t vaddr; /* 0: not readable by the CPU */
    uint32_t rest[10];
} cap_gf_surface_info_t;

extern int gf_dev_attach(gf_dev_t *pdev, unsigned idx, cap_gf_dev_info_t *info);
extern int gf_display_attach(gf_display_t *pdisp, gf_dev_t dev, unsigned idx, cap_gf_display_info_t *info);
extern int gf_surface_attach_by_sid(gf_surface_t *psurf, gf_dev_t dev, uint32_t sid);
extern int gf_surface_get_info(gf_surface_t surf, cap_gf_surface_info_t *info);
extern void gf_surface_free(gf_surface_t surf);
extern int gf_context_create(gf_context_t *pctx);
extern int gf_context_set_surface(gf_context_t ctx, gf_surface_t surf);
extern void gf_context_set_fgcolor(gf_context_t ctx, uint32_t argb);
extern int gf_draw_begin(gf_context_t ctx);
extern void gf_draw_end(gf_context_t ctx);
extern int gf_draw_rect(gf_context_t ctx, int x1, int y1, int x2, int y2);
extern int gf_draw_blit2(
    gf_context_t ctx,
    gf_surface_t ssurf, gf_surface_t dsurf,
    int sx1, int sy1, int sx2, int sy2,
    int dx, int dy
);
extern int gf_draw_flush(gf_context_t ctx);

extern int lmgrComponentConnect(void);
extern int lmgrComponentDisconnect(void);
extern int lmgrRegisterDisplayable(int cid, int w, int h, int flags);
extern int lmgrUnregisterDisplayable(int cid);
extern int lmgrGetVfb(int cid, int32_t vfb_out[3]);
extern int lmgrUpdateVfb(int cid);
extern int lmgrShowDisplayables(const int *cids, int count, int flags);

#define CAP_HMI_CID 256
#define CAP_MAX_SURFS 4

typedef struct {
    gf_dev_t dev;
    gf_display_t disp;
    int cid;
    int scr_w;
    int scr_h;
    int surf_w;
    int surf_h;
    int n_surfs;
    int shown;
    int32_t sids[CAP_MAX_SURFS];
    gf_surface_t surfs[CAP_MAX_SURFS];
    gf_context_t ctxs[CAP_MAX_SURFS];
    int n_hmi_surfs;
    int32_t hmi_sids[CAP_MAX_SURFS];
    gf_surface_t hmi_surfs[CAP_MAX_SURFS];
} cap_display_t;

static inline int cap_display_collect_vfb(cap_display_t *d) {
    int32_t vfb[3] = {-1, -1, -1};
    int32_t sid;
    int i;
    gf_surface_t sf = NULL;
    gf_context_t cx = NULL;
    cap_gf_surface_info_t si;

    if (d->n_surfs >= CAP_MAX_SURFS)
        return 0;
    if (lmgrGetVfb(d->cid, vfb) != 0)
        return -1;
    /* Only vfb[0] is the 32bpp color surface; never touch vfb[2] (8-bit font/alpha). */
    sid = vfb[0];
    if (sid < 0)
        return 0;
    for (i = 0; i < d->n_surfs; i++) {
        if (d->sids[i] == sid)
            return 0;
    }
    if (gf_surface_attach_by_sid(&sf, d->dev, (uint32_t)sid) != 0 || !sf)
        return -1;
    memset(&si, 0, sizeof(si));
    gf_surface_get_info(sf, &si);
    if (si.w < d->scr_w / 2 || si.h < d->scr_h / 2 || si.stride < (uint32_t)si.w * 4u) {
        gf_surface_free(sf);
        return 0;
    }
    if (gf_context_create(&cx) != 0 || !cx) {
        gf_surface_free(sf);
        return -1;
    }
    if (gf_context_set_surface(cx, sf) != 0) {
        gf_surface_free(sf);
        return -1;
    }
    d->sids[d->n_surfs] = sid;
    d->surfs[d->n_surfs] = sf;
    d->ctxs[d->n_surfs] = cx;
    if (d->n_surfs == 0) {
        d->surf_w = si.w;
        d->surf_h = si.h;
    }
    d->n_surfs++;
    return 1;
}

static inline int cap_display_open(cap_display_t *d, int cid) {
    cap_gf_dev_info_t di;
    cap_gf_display_info_t disp_info;

    memset(d, 0, sizeof(*d));
    d->cid = cid;
    memset(&di, 0, sizeof(di));
    if (gf_dev_attach(&d->dev, 0, &di) != 0)
        return -1;
    memset(&disp_info, 0, sizeof(disp_info));
    if (gf_display_attach(&d->disp, d->dev, 0, &disp_info) != 0)
        return -2;
    d->scr_w = (disp_info.xres > 0) ? (int)disp_info.xres : 1280;
    d->scr_h = (disp_info.yres > 0) ? (int)disp_info.yres : 480;
    if (lmgrComponentConnect() != 0)
        return -3;
    if (lmgrRegisterDisplayable(d->cid, d->scr_w, d->scr_h, 0) != 0) {
        lmgrComponentDisconnect();
        return -4;
    }
    cap_display_collect_vfb(d);
    if (d->n_surfs <= 0) {
        lmgrUnregisterDisplayable(d->cid);
        lmgrComponentDisconnect();
        return -5;
    }
    return 0;
}

/* Read-only attach to HmiMain's live 32bpp color VFB surface (cid=256) so caprun can
 * hardware-blit the live BMW top bar & right Split-Screen pane onto cid=301 without
 * ever demoting cid=256 to GF layer 7 (which Carmine rejects with Error 2!). */
static inline gf_surface_t cap_display_get_hmi_surface(cap_display_t *d) {
    int32_t vfb[3] = {-1, -1, -1};
    int32_t sid;
    int i;
    gf_surface_t sf = NULL;
    cap_gf_surface_info_t si;

    if (lmgrGetVfb(CAP_HMI_CID, vfb) != 0)
        return (d->n_hmi_surfs > 0) ? d->hmi_surfs[d->n_hmi_surfs - 1] : NULL;
    sid = vfb[0];
    if (sid < 0)
        return (d->n_hmi_surfs > 0) ? d->hmi_surfs[d->n_hmi_surfs - 1] : NULL;
    for (i = 0; i < d->n_hmi_surfs; i++) {
        if (d->hmi_sids[i] == sid)
            return d->hmi_surfs[i];
    }
    if (d->n_hmi_surfs >= CAP_MAX_SURFS)
        return d->hmi_surfs[d->n_hmi_surfs - 1];
    if (gf_surface_attach_by_sid(&sf, d->dev, (uint32_t)sid) != 0 || !sf)
        return (d->n_hmi_surfs > 0) ? d->hmi_surfs[d->n_hmi_surfs - 1] : NULL;
    memset(&si, 0, sizeof(si));
    gf_surface_get_info(sf, &si);
    if (si.w < d->scr_w / 2 || si.h < d->scr_h / 2 || si.stride < (uint32_t)si.w * 4u) {
        gf_surface_free(sf);
        return (d->n_hmi_surfs > 0) ? d->hmi_surfs[d->n_hmi_surfs - 1] : NULL;
    }
    d->hmi_sids[d->n_hmi_surfs] = sid;
    d->hmi_surfs[d->n_hmi_surfs] = sf;
    d->n_hmi_surfs++;
    return sf;
}

static inline void cap_display_show(cap_display_t *d) {
    int cid = d->cid;
    lmgrUpdateVfb(d->cid);
    if (!d->shown) {
        /* Collect back-buffer surface after first flip if double-buffered */
        cap_display_collect_vfb(d);
        lmgrShowDisplayables(&cid, 1, 0);
        d->shown = 1;
    }
}

static inline void cap_display_close(cap_display_t *d) {
    int i;
    if (d->shown) {
        int hmi = CAP_HMI_CID;
        lmgrShowDisplayables(&hmi, 1, 0);
        d->shown = 0;
    }
    for (i = 0; i < d->n_hmi_surfs; i++) {
        if (d->hmi_surfs[i])
            gf_surface_free(d->hmi_surfs[i]);
        d->hmi_surfs[i] = NULL;
    }
    d->n_hmi_surfs = 0;
    for (i = 0; i < d->n_surfs; i++) {
        if (d->surfs[i])
            gf_surface_free(d->surfs[i]);
        d->surfs[i] = NULL;
    }
    d->n_surfs = 0;
    lmgrUnregisterDisplayable(d->cid);
    lmgrComponentDisconnect();
}

static inline void cap_fill_rect(gf_context_t cx, int x, int y, int w, int h, uint32_t argb) {
    if (w <= 0 || h <= 0)
        return;
    gf_context_set_fgcolor(cx, argb);
    gf_draw_rect(cx, x, y, x + w - 1, y + h - 1);
}

static inline void cap_frame_rect(gf_context_t cx, int x, int y, int w, int h, int t, uint32_t argb) {
    if (w <= 0 || h <= 0 || t <= 0)
        return;
    cap_fill_rect(cx, x, y, w, t, argb);
    cap_fill_rect(cx, x, y + h - t, w, t, argb);
    cap_fill_rect(cx, x, y + t, t, h - 2 * t, argb);
    cap_fill_rect(cx, x + w - t, y + t, t, h - 2 * t, argb);
}

#endif
