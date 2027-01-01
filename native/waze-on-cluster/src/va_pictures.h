// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* A few NV12 surfaces of the video driver (libva) that VPP writes pictures
 * into and the cluster renderer's GPU code reads from (cluster-render's
 * PROTOCOL.md "Pictures"), so that no picture passes through the CPU.
 *
 * Thread: the decoder's. A picture handed out may be let go of on any. */
#ifndef WOC_VA_PICTURES_H
#define WOC_VA_PICTURES_H

#include <stdint.h>

#include <atomic>
#include <memory>
#include <string>
#include <vector>

#include "cluster_render/client.h"

namespace woc {

class VaPictures {
public:
    /* The renderer holds three, its client one it has just let go of and one on
     * its way; one waits to be taken, and one is written. */
    static const unsigned kCount = 7;

    /* Of w x h (w a multiple of 4, h even) on the VA display; null with *why. */
    static std::shared_ptr<VaPictures> make(void *va, uint32_t w, uint32_t h, std::string *why);
    virtual ~VaPictures() {}

    const std::shared_ptr<const cr::PictureSet> &set() const { return set_; }
    /* One that nobody holds; null: none. */
    std::shared_ptr<cr::Picture> next()
    {
        if (pics_.empty())
            for (unsigned k = 0; k < set_->fds.size(); k++) {
                pics_.push_back(std::make_shared<cr::Picture>());
                pics_.back()->set = set_;
                pics_.back()->index = k;
            }
        for (const auto &p : pics_)
            if (p.use_count() == 1) {
                /* What its last holder did to it was before it let go. */
                std::atomic_thread_fence(std::memory_order_acquire);
                return p;
            }
        return nullptr;
    }
    /* What MSDK's frame allocator says a picture's handle is: a VASurfaceID's
     * address. */
    virtual void *handle(unsigned k) = 0;
    /* Every step-th luma sample of every step-th row of a picture. Slow for
     * each: the CPU reads the GPU's memory uncached. */
    virtual bool luma(unsigned k, uint32_t step, std::vector<uint8_t> *out) = 0;

protected:
    std::shared_ptr<const cr::PictureSet> set_;
    std::vector<std::shared_ptr<cr::Picture>> pics_;
};

}  // namespace woc

#endif
