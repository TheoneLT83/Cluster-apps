// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* A few NV12 surfaces of the video driver (libva) that pictures are decoded
 * or scaled into and the cluster renderer's GPU code reads from
 * (cluster-render's PROTOCOL.md "Pictures"), so that no picture passes
 * through the CPU.
 *
 * Thread: the decoder's. A picture handed out may be let go of on any. */
#ifndef WOC_VA_PICTURES_H
#define WOC_VA_PICTURES_H

#include <stdint.h>

#include <memory>
#include <string>
#include <vector>

#include "cluster_render/client.h"
#include "h264_refs.h"
#include "va_api.h"

namespace woc {

class VaPictures : public std::enable_shared_from_this<VaPictures> {
public:
    /* The renderer holds three, its client one it has just let go of and one on
     * its way; one waits to be taken, and one is written. It takes no more
     * than these. */
    static const unsigned kCount = 7;

    /* Of w x h (w a multiple of 4, h even), the top left of surfaces of
     * sw x sh, on the VA display; null with *why. */
    static std::shared_ptr<VaPictures> make(VADisplay va, uint32_t w, uint32_t h, uint32_t sw, uint32_t sh, std::string *why);
    ~VaPictures();

    const std::shared_ptr<const cr::PictureSet> &set() const { return set_; }
    bool is(uint32_t w, uint32_t h, uint32_t sw, uint32_t sh) const
    {
        return set_->w == w && set_->h == h && sw_ == sw && sh_ == sh;
    }
    /* One that nobody holds; null: none. */
    std::shared_ptr<cr::Picture> next();
    /* Its surface, which holds it. */
    std::shared_ptr<Surface> surface(const std::shared_ptr<cr::Picture> &p);
    /* Whether s is one's surface that is all that holds it. */
    bool held_by_surface(const Surface &s) const;
    /* Every step-th luma sample of every step-th row of a picture. Slow for
     * each: the CPU reads the GPU's memory uncached. */
    bool luma(unsigned k, uint32_t step, std::vector<uint8_t> *out);

private:
    VaPictures() {}
    bool open(uint32_t w, uint32_t h, std::string *why);

    VADisplay va_ = nullptr;
    uint32_t sw_ = 0, sh_ = 0;
    std::vector<VASurfaceID> ids_;
    std::vector<VAImage> images_;
    std::shared_ptr<const cr::PictureSet> set_;
    std::vector<std::shared_ptr<cr::Picture>> pics_;
};

}  // namespace woc

#endif
