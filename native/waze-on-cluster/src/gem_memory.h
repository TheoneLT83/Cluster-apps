// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* Memory of the GPU that the CPU reads through its caches: a buffer of the
 * kernel's driver (i915), mapped, and as a dma-buf for the video driver. */
#ifndef WOC_GEM_MEMORY_H
#define WOC_GEM_MEMORY_H

#include <stddef.h>
#include <stdint.h>
#include <memory>
#include <string>

namespace woc {

class GemMemory {
public:
    /* dev: the render node. Null with *why. */
    static std::unique_ptr<GemMemory> make(const char *dev, size_t size, std::string *why);
    ~GemMemory();

    const uint8_t *data() const { return data_; }
    int dma_buf() const { return dma_buf_; }

private:
    GemMemory() {}
    int dma_buf_ = -1;
    uint8_t *data_ = nullptr;
    size_t size_ = 0;
};

}  // namespace woc

#endif
