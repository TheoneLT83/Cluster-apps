// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 mlurker@gmail.com
/* The part of a decoded picture that becomes the map: `src_crop` in the
 * conf, "SWxSH:X,Y,W,H". It applies only to a picture of exactly SW x SH, so
 * one setting can serve a phone that draws its UI in part of its picture
 * (Android Auto's cluster view: a 1280x720 picture with the map in its top
 * 1280x564) without touching a stream of another size (CarPlay's, already
 * the map's own size). Empty: the whole picture. Every number is even
 * (4:2:0), the rect lies inside the picture and is at least 16x16. */
#ifndef WOC_SOURCE_CROP_H
#define WOC_SOURCE_CROP_H

#include <stdint.h>
#include <stdio.h>
#include <string>

namespace woc {

struct SourceCrop {
    uint32_t seq_w = 0, seq_h = 0;   /* 0: no crop */
    uint32_t x = 0, y = 0, w = 0, h = 0;

    bool enabled() const { return seq_w != 0; }
    bool applies(uint32_t sw, uint32_t sh) const { return enabled() && sw == seq_w && sh == seq_h; }
};

/* The part of a layout's picture the HUD shows (layout_state.h "hud"), in
 * the picture's pixels; w 0: all of it. */
struct HudPart {
    uint32_t x = 0, y = 0, w = 0, h = 0;

    bool set() const { return w != 0; }
    bool operator==(const HudPart &o) const { return x == o.x && y == o.y && w == o.w && h == o.h; }
    bool operator!=(const HudPart &o) const { return !(*this == o); }
};

/* A layout of the phone's stream (layout_state.h): the part of a picture of
 * crop's size (crop.seq_w x crop.seq_h) that becomes the map, made at
 * out_w x out_h, and of that the part the HUD shows. Unset (crop unset):
 * none. */
struct LayoutCrop {
    SourceCrop crop;
    uint32_t out_w = 0, out_h = 0;
    HudPart hud;

    bool set() const { return crop.enabled(); }
    bool operator==(const LayoutCrop &o) const
    {
        return crop.seq_w == o.crop.seq_w && crop.seq_h == o.crop.seq_h && crop.x == o.crop.x && crop.y == o.crop.y &&
               crop.w == o.crop.w && crop.h == o.crop.h && out_w == o.out_w && out_h == o.out_h && hud == o.hud;
    }
    bool operator!=(const LayoutCrop &o) const { return !(*this == o); }
};

/* Parses `text` into *out. Returns null, or why it cannot be used. */
inline const char *parse_source_crop(const std::string &text, SourceCrop *out)
{
    *out = SourceCrop();
    if (text.empty())
        return nullptr;
    unsigned sw, sh, x, y, w, h;
    char tail;
    if (sscanf(text.c_str(), "%ux%u:%u,%u,%u,%u%c", &sw, &sh, &x, &y, &w, &h, &tail) != 6)
        return "must be SWxSH:X,Y,W,H, or empty";
    if (sw == 0 || sh == 0 || sw > 4096 || sh > 4096)
        return "the picture size must be from 1x1 to 4096x4096";
    if ((sw | sh | x | y | w | h) & 1)
        return "every number must be even (4:2:0)";
    if (w < 16 || h < 16)
        return "the rect must be at least 16x16";
    if ((uint64_t)x + w > sw || (uint64_t)y + h > sh)
        return "the rect must lie inside the picture";
    out->seq_w = sw;
    out->seq_h = sh;
    out->x = x;
    out->y = y;
    out->w = w;
    out->h = h;
    return nullptr;
}

/* A decoded picture's visible rect, *x,*y,*w,*h: replaced by the crop's rect
 * inside it when the picture is SW x SH, else left as it is. Returns whether
 * it applied. */
template <typename T>
inline bool crop_picture(const SourceCrop &c, T *x, T *y, T *w, T *h)
{
    if (!c.applies(*w, *h))
        return false;
    *x = (T)(*x + c.x);
    *y = (T)(*y + c.y);
    *w = (T)c.w;
    *h = (T)c.h;
    return true;
}

}  // namespace woc

#endif
