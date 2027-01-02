/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
#include "gpu_tiles.h"

#include <dlfcn.h>
#include <fcntl.h>
#include <sys/mman.h>
#include <unistd.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>

#include "gpu_tile_shaders.h"
#include "log.h"
#include "video_tiles.h"
#include "yuv_atlas.h"

namespace crs {

namespace {

typedef unsigned U;
typedef void *P;

const U kStorage = 0x90D2, kTexture2D = 0x0DE1, kTexture0 = 0x84C0, kRgba = 0x1908, kRgba8 = 0x8058, kBytes = 0x1401,
        kDynamicCopy = 0x88EA, kDynamicRead = 0x88E9, kDynamicDraw = 0x88E8, kMapRead = 1,
        kStorageBarrier = 0x2000, kBufferBarrier = 0x200;
const char *const kDevice = "/dev/dri/renderD128";
/* The passes' buffers, by their bindings in the shaders; kPixels is read()'s
 * in kOut's place. */
enum { kQuarters, kCounts, kOut, kLists, kMarks, kPixels, kBuffers };
/* Prices tried round the last picture's: an eighth of an octave apart, or to
 * find one from nothing an octave, then a fifth. */
const float kNear = 0.125f, kSeek = 1, kSeekNear = 0.2f, kSeekFrom = 256;
/* crk::TileCoder's bound on the lowest price a picture is measured for. */
const float kMostLeast = 300;
/* A wait this long is a GPU that hangs. */
const uint64_t kHangNs = 1000000000;

size_t mark_words(uint32_t w, uint32_t h) { return ((size_t)crk::tiles_across(w) * crk::tiles_down(h) + 31) / 32; }
bool padded(uint32_t w, uint32_t h) { return w % crk::kVideoTile || h % crk::kVideoTile; }

}  // namespace

/* EGL's and GLES's functions, and the two contexts: the callers', and one
 * that shares its objects, in which the shaders are compiled meanwhile. */
struct GlApi {
    P egl = nullptr, gbm_lib = nullptr, gbm = nullptr, display = nullptr, context = nullptr, loader = nullptr;
    int fd = -1;
    bool dma_buf = false;
    P (*proc)(const char *) = nullptr;
    U (*make_current)(P, P, P, P);
    U (*destroy_context)(P, P);
    P (*create_image)(P, P, U, P, const int *);
    U (*destroy_image)(P, P);
    void (*image_texture)(U, P);
    U (*CreateShader)(U);
    void (*ShaderSource)(U, int, const char *const *, const int *);
    void (*CompileShader)(U);
    void (*DeleteShader)(U);
    void (*GetShaderInfoLog)(U, int, int *, char *);
    U (*CreateProgram)();
    void (*AttachShader)(U, U);
    void (*LinkProgram)(U);
    void (*GetProgramiv)(U, U, int *);
    void (*UseProgram)(U);
    void (*Uniform1i)(int, int);
    void (*Uniform1f)(int, float);
    void (*Uniform2i)(int, int, int);
    void (*Uniform2f)(int, float, float);
    void (*GenTextures)(int, U *);
    void (*DeleteTextures)(int, const U *);
    void (*ActiveTexture)(U);
    void (*BindTexture)(U, U);
    void (*TexParameteri)(U, U, int);
    void (*TexStorage2D)(U, int, U, int, int);
    void (*TexSubImage2D)(U, int, int, int, int, int, U, U, const void *);
    void (*GenBuffers)(int, U *);
    void (*DeleteBuffers)(int, const U *);
    void (*BindBuffer)(U, U);
    void (*BindBufferBase)(U, U, U);
    void (*BufferData)(U, long, const void *, U);
    void (*BufferSubData)(U, long, long, const void *);
    P (*MapBufferRange)(U, long, long, U);
    unsigned char (*UnmapBuffer)(U);
    void (*DispatchCompute)(U, U, U);
    void (*MemoryBarrier)(U);
    P (*FenceSync)(U, U);
    U (*ClientWaitSync)(P, U, uint64_t);
    void (*DeleteSync)(P);
    void (*Flush)();
    void (*Finish)();
    U (*GetError)();

    bool open(std::string *why);
    ~GlApi();
};

GlApi::~GlApi()
{
    /* The library's terminate would wait for the display's other users. */
    if (display && context) {
        make_current(display, nullptr, nullptr, nullptr);
        destroy_context(display, context);
        if (loader)
            destroy_context(display, loader);
    }
    if (fd >= 0)
        close(fd);
}

bool GlApi::open(std::string *why)
{
    egl = dlopen("libEGL.so.1", RTLD_NOW);
    proc = egl ? (P(*)(const char *))dlsym(egl, "eglGetProcAddress") : nullptr;
    if (!proc) {
        *why = "no EGL";
        return false;
    }
    const char *missing = nullptr;
    auto lib = [&](auto *f, const char *name) {
        *f = (typename std::remove_pointer<decltype(f)>::type)dlsym(egl, name);
        missing = *f ? missing : name;
    };
    auto get = [&](auto *f, const char *name) {
        *f = (typename std::remove_pointer<decltype(f)>::type)proc(name);
        missing = *f ? missing : name;
    };
    P (*platform)(U, P, const int *);
    U (*initialize)(P, int *, int *), (*bind_api)(U), (*choose)(P, const int *, P *, int, int *);
    P (*create)(P, P, P, const int *);
    const char *(*query)(P, int);
    get(&platform, "eglGetPlatformDisplayEXT");
    lib(&initialize, "eglInitialize");
    lib(&bind_api, "eglBindAPI");
    lib(&choose, "eglChooseConfig");
    lib(&create, "eglCreateContext");
    lib(&query, "eglQueryString");
    lib(&make_current, "eglMakeCurrent");
    lib(&destroy_context, "eglDestroyContext");
#define GET(f) get(&f, "gl" #f)
    GET(CreateShader); GET(ShaderSource); GET(CompileShader); GET(DeleteShader); GET(GetShaderInfoLog);
    GET(CreateProgram); GET(AttachShader); GET(LinkProgram); GET(GetProgramiv); GET(UseProgram);
    GET(Uniform1i); GET(Uniform1f); GET(Uniform2i); GET(Uniform2f);
    GET(GenTextures); GET(DeleteTextures); GET(ActiveTexture); GET(BindTexture); GET(TexParameteri); GET(TexStorage2D);
    GET(TexSubImage2D);
    GET(GenBuffers); GET(DeleteBuffers); GET(BindBuffer); GET(BindBufferBase); GET(BufferData); GET(BufferSubData);
    GET(MapBufferRange); GET(UnmapBuffer); GET(DispatchCompute); GET(MemoryBarrier);
    GET(FenceSync); GET(ClientWaitSync); GET(DeleteSync); GET(Flush); GET(Finish); GET(GetError);
#undef GET
    if (missing) {
        *why = std::string("no ") + missing;
        return false;
    }
    /* The render node, or without one a display of no device (the tests'). */
    fd = ::open(kDevice, O_RDWR | O_CLOEXEC);
    gbm_lib = fd >= 0 ? dlopen("libgbm.so.1", RTLD_NOW) : nullptr;
    auto make_gbm = gbm_lib ? (P(*)(int))dlsym(gbm_lib, "gbm_create_device") : nullptr;
    gbm = make_gbm ? make_gbm(fd) : nullptr;
    display = gbm ? platform(0x31D7, gbm, nullptr) : platform(0x31DD, nullptr, nullptr);
    int major, minor, n = 0;
    if (!display || !initialize(display, &major, &minor) || !bind_api(0x30A0)) {
        *why = "no EGL display";
        return false;
    }
    const char *ext = query(display, 0x3055);
    const bool priority = ext && std::strstr(ext, "EGL_IMG_context_priority");
    dma_buf = ext && std::strstr(ext, "EGL_EXT_image_dma_buf_import");
    create_image = (P(*)(P, P, U, P, const int *))proc("eglCreateImageKHR");
    destroy_image = (U(*)(P, P))proc("eglDestroyImageKHR");
    image_texture = (void (*)(U, P))proc("glEGLImageTargetTexture2DOES");
    dma_buf = dma_buf && create_image && destroy_image && image_texture;
    P config = nullptr;
    const int want[] = {0x3040, 0x40 /* GLES 3 */, 0x3038};
    const int attrs[] = {0x3098, 3, 0x30FB, 1, priority ? 0x3100 : 0x3038, 0x3103 /* low */, 0x3038};
    choose(display, want, &config, 1, &n);
    context = create(display, n ? config : nullptr, nullptr, attrs);
    loader = context ? create(display, n ? config : nullptr, context, attrs) : nullptr;
    if (!loader) {
        *why = "no GLES 3.1 context";
        return false;
    }
    return true;
}

GpuPicture::~GpuPicture()
{
    if (tex_[0])
        gl_->DeleteTextures(2, tex_);
    for (P image : image_)
        if (image)
            gl_->destroy_image(gl_->display, image);
}

TileGpu::TileGpu()
{
    state_[0] = state_[1] = -1;
}

TileGpu::~TileGpu()
{
    if (loader_.joinable())
        loader_.join();
    if (current_)
        gl_->DeleteBuffers(kBuffers, buffer_);
}

void TileGpu::start(uint32_t w, uint32_t h)
{
    const bool pad = padded(w, h);
    /* One set at a time; the other when it is asked for again. */
    if (state_[pad] >= 0 || state_[!pad] == (int)State::Starting || failed_)
        return;
    if (loader_.joinable())
        loader_.join();
    state_[pad] = (int)State::Starting;
    loader_ = std::thread(&TileGpu::load, this, pad);
}

TileGpu::State TileGpu::state(uint32_t w, uint32_t h, std::string *why)
{
    const bool pad = padded(w, h);
    int s = state_[pad];
    if (s < 0) {
        start(w, h);
        s = (int)State::Starting;
    }
    if (failed_ || s == (int)State::Failed) {
        *why = failed_ ? why_ : load_why_[pad];
        return State::Failed;
    }
    return (State)s;
}

void TileGpu::load(bool pad)
{
    std::string why;
    std::shared_ptr<GlApi> gl = gl_;
    bool good = true;
    if (!gl) {
        gl = std::make_shared<GlApi>();
        good = gl->open(&why);
    }
    if (good) {
        if (!gl_)   /* read by the loop thread once a set is ready */
            gl_ = gl;
        good = gl->make_current(gl->display, nullptr, nullptr, gl->loader) != 0;
        if (!good)
            why = "its context was refused";
        good = good && make_programs(pad, &why);
        gl->make_current(gl->display, nullptr, nullptr, nullptr);
    }
    if (!good) {
        load_why_[pad] = why;
        cld::log('E', "gpu: the GPU code could not be loaded: %s", why.c_str());
    } else {
        cld::log('I', "gpu: video tiles are coded on the GPU%s", pad ? " (sides not multiples of 16)" : "");
    }
    state_[pad] = (int)(good ? State::Ready : State::Failed);
}

bool TileGpu::make_programs(bool pad, std::string *why)
{
    GlApi &g = *gl_;
    auto make = [&](const char *a, const char *b) -> U {
        const U s = g.CreateShader(0x91B9 /* compute */), p = g.CreateProgram();
        const char *src[] = {"#version 310 es\n", pad ? "#define PADDED\n" : "", kGpuHead, a, b};
        g.ShaderSource(s, 5, src, nullptr);
        g.CompileShader(s);
        g.AttachShader(p, s);
        g.LinkProgram(p);
        int good = 0;
        g.GetProgramiv(p, 0x8B82 /* link status */, &good);
        if (!good) {
            char log[400] = "";
            g.GetShaderInfoLog(s, sizeof log, nullptr, log);
            *why = std::string("a shader was refused: ") + log;
        }
        g.DeleteShader(s);
        return good ? p : 0;
    };
    Programs &p = programs_[pad];
    const bool good = (p.compare = make(kGpuCompare, "")) && (p.measure = make(kGpuMeasure, "")) &&
                      (p.count = make(kGpuPick, kGpuCount)) && (p.choose = make(kGpuPick, kGpuChoose)) &&
                      (p.code = make(kGpuCode, "")) && (p.read = make(kGpuRead, ""));
    g.Finish();
    return good;
}

bool TileGpu::fail(const std::string &why)
{
    if (!failed_)
        cld::log('E', "gpu: %s", why.c_str());
    failed_ = true;
    why_ = why;
    return false;
}

bool TileGpu::current()
{
    if (failed_)
        return false;
    if (current_)
        return true;
    if (!gl_->make_current(gl_->display, nullptr, nullptr, gl_->context))
        return fail("its context was refused");
    gl_->GenBuffers(kBuffers, buffer_);
    return current_ = true;
}

static void nearest(GlApi &g)
{
    for (U k : {0x2801u, 0x2800u})
        g.TexParameteri(kTexture2D, k, 0x2600);
}

std::shared_ptr<GpuPicture> TileGpu::import(int fd, const GpuLayout &at, std::string *why)
{
    *why = "the GPU takes no buffers";
    if (!current() || (gl_->gbm && !gl_->dma_buf))
        return nullptr;
    GlApi &g = *gl_;
    std::shared_ptr<GpuPicture> p(new GpuPicture);
    p->gl_ = gl_;
    p->w_ = at.w;
    p->h_ = at.h;
    p->at_ = at;
    if (!g.gbm) {
        const size_t size = at.uv_at + (size_t)at.pitch * at.h / 2;
        void *m = mmap(nullptr, size, PROT_READ, MAP_SHARED, fd, 0);
        if (m == MAP_FAILED)
            return nullptr;
        p->file_.reset((const uint8_t *)m, [size](const uint8_t *m) { munmap(const_cast<uint8_t *>(m), size); });
        storage(p.get());
        changed(p.get());
        why->clear();
        return p;
    }
    while (g.GetError()) {
    }
    g.GenTextures(2, p->tex_);
    for (int k = 0; k < 2; k++) {
        const int attrs[] = {0x3057, (int)at.w / 4, 0x3056, (int)(k ? at.h / 2 : at.h), 0x3271, 0x34324241 /* ABGR8888 */,
                             0x3272, fd, 0x3273, (int)(k ? at.uv_at : at.y_at), 0x3274, (int)at.pitch, 0x3038};
        p->image_[k] = g.create_image(g.display, nullptr, 0x3270 /* dma-buf */, nullptr, attrs);
        g.BindTexture(kTexture2D, p->tex_[k]);
        if (p->image_[k])
            g.image_texture(kTexture2D, p->image_[k]);
        nearest(g);
        if (!p->image_[k] || g.GetError()) {
            *why = k ? "its chroma was refused" : "its luma was refused";
            return nullptr;
        }
    }
    why->clear();
    return p;
}

/* Textures of its own for a picture. */
void TileGpu::storage(GpuPicture *p)
{
    GlApi &g = *gl_;
    g.GenTextures(2, p->tex_);
    for (int k = 0; k < 2; k++) {
        g.BindTexture(kTexture2D, p->tex_[k]);
        g.TexStorage2D(kTexture2D, 1, kRgba8, (int)p->w_ / 4, (int)(k ? p->h_ / 2 : p->h_));
        nearest(g);
    }
}

void TileGpu::changed(GpuPicture *p)
{
    if (ahead_ == p)
        ahead_ = nullptr;
    if (!p->file_ || !current())
        return;
    GlApi &g = *gl_;
    for (int k = 0; k < 2; k++) {
        g.BindTexture(kTexture2D, p->tex_[k]);
        for (uint32_t y = 0; y < (k ? p->h_ / 2 : p->h_); y++)
            g.TexSubImage2D(kTexture2D, 0, 0, (int)y, (int)p->w_ / 4, 1, kRgba, kBytes,
                            p->file_.get() + (k ? p->at_.uv_at : p->at_.y_at) + (size_t)y * p->at_.pitch);
    }
}

std::shared_ptr<GpuPicture> TileGpu::upload(const uint8_t *atlas, uint32_t w, uint32_t h)
{
    if (!current())
        return nullptr;
    GlApi &g = *gl_;
    std::shared_ptr<GpuPicture> p(new GpuPicture);
    p->gl_ = gl_;
    p->w_ = w;
    p->h_ = h;
    nv12_.resize((size_t)w * h / 2);
    for (uint32_t y = 0; y < h / 2; y++)
        for (uint32_t x = 0; x < w / 2; x++) {
            nv12_[(size_t)y * w + 2 * x] = atlas[(size_t)(h + y) * w + x];
            nv12_[(size_t)y * w + 2 * x + 1] = atlas[(size_t)(h + y) * w + w / 2 + x];
        }
    storage(p.get());
    for (int k = 0; k < 2; k++) {
        g.BindTexture(kTexture2D, p->tex_[k]);
        g.TexSubImage2D(kTexture2D, 0, 0, 0, (int)w / 4, (int)(k ? h / 2 : h), kRgba, kBytes, k ? nv12_.data() : atlas);
    }
    return p;
}

/* Reading any of a buffer, the driver flushes all of it from the CPU's cache:
 * one much larger than its need is made again. */
void TileGpu::reserve(unsigned k, size_t bytes, unsigned usage)
{
    GlApi &g = *gl_;
    g.BindBuffer(kStorage, buffer_[k]);
    const size_t pages = (bytes + 0xfff) & ~(size_t)0xfff;
    if (size_[k] < bytes || size_[k] > 2 * pages) {
        size_[k] = pages;
        g.BufferData(kStorage, (long)size_[k], nullptr, usage);
    }
    g.BindBufferBase(kStorage, k == kPixels ? (unsigned)kOut : k, buffer_[k]);
}

bool TileGpu::get(unsigned k, size_t bytes, void *out)
{
    GlApi &g = *gl_;
    g.BindBuffer(kStorage, buffer_[k]);
    const void *p = g.MapBufferRange(kStorage, 0, (long)bytes, kMapRead);
    if (!p)
        return fail("a result could not be read");
    std::memcpy(out, p, bytes);
    g.UnmapBuffer(kStorage);
    return true;
}

bool TileGpu::wait()
{
    GlApi &g = *gl_;
    P s = g.FenceSync(0x9117 /* commands complete */, 0);
    g.Flush();
    const U r = g.ClientWaitSync(s, 1, kHangNs);
    g.DeleteSync(s);
    if (r != 0x911A && r != 0x911C)   /* signalled already, or within the wait */
        return fail("it did not answer within a second");
    return true;
}

void TileGpu::use(unsigned program, const GpuPicture &p, const GpuPicture *was)
{
    GlApi &g = *gl_;
    g.UseProgram(program);
    const U tex[] = {p.tex_[0], p.tex_[1], was ? was->tex_[0] : 0, was ? was->tex_[1] : 0};
    for (U k = 0; k < (was ? 4 : 2); k++) {
        g.ActiveTexture(kTexture0 + k);
        g.BindTexture(kTexture2D, tex[k]);
    }
    g.Uniform2i(0, (int)crk::tiles_across(p.w_), (int)crk::tiles_down(p.h_));
    g.Uniform1i(4, 4);
    g.Uniform1i(5, 8);
    g.Uniform2i(7, (int)p.w_, (int)p.h_);
}

bool TileGpu::read(const GpuPicture &p, uint8_t *atlas)
{
    if (!current())
        return false;
    GlApi &g = *gl_;
    const size_t bytes = (size_t)p.w_ * p.h_ * 3 / 2;
    reserve(kPixels, bytes, kDynamicRead);
    use(programs_[padded(p.w_, p.h_)].read, p, nullptr);
    g.DispatchCompute((p.w_ / 4 + 7) / 8, (p.h_ * 3 / 2 + 1) / 2, 1);
    g.MemoryBarrier(kBufferBarrier);
    if (!wait())
        return false;
    g.BindBuffer(kStorage, buffer_[kPixels]);
    const uint8_t *px = (const uint8_t *)g.MapBufferRange(kStorage, 0, (long)bytes, kMapRead);
    if (!px)
        return fail("a picture could not be read");
    crk::pack_nv12_atlas(px, p.w_, px + (size_t)p.w_ * p.h_, p.w_, p.w_, p.h_, atlas, 0);
    g.UnmapBuffer(kStorage);
    stats_.read++;
    return true;
}

size_t TileGpu::data_limit(uint32_t w, uint32_t h, size_t limit)
{
    return std::min(limit, crk::tile_data_max(w, h)) / 4 * 4;
}

/* The price a picture is measured for, when the last one's was price. */
static float least_of(float price) { return std::max(crk::kBestTilePrice, std::min(price / 2, kMostLeast)); }
static float price_at(float middle, float step, int k)
{
    return std::max(crk::kBestTilePrice, middle * exp2f((float)(k - 5) * step));
}

bool TileGpu::compare(const GpuPicture &now, const GpuPicture &was, unsigned level_bits, uint32_t threshold,
                      std::vector<uint32_t> *any, std::vector<uint32_t> *past, const Job *next)
{
    ahead_ = nullptr;
    if (!current())
        return false;
    GlApi &g = *gl_;
    const size_t words = mark_words(now.w_, now.h_);
    sent_.assign(3 * words, 0);
    if (next) {
        ahead_job_ = *next;
        std::copy(next->marks.begin(), next->marks.end(), sent_.begin());
        reserve_coder(now, *next);
    }
    reserve(kMarks, sent_.size() * 4, kDynamicDraw);
    g.BufferSubData(kStorage, 0, (long)sent_.size() * 4, sent_.data());
    use(programs_[padded(now.w_, now.h_)].compare, now, &was);
    g.Uniform2f(8, (float)(1u << level_bits), level_bits ? (float)(1u << (level_bits - 1)) : 0.f);
    g.Uniform1f(9, (float)threshold);
    g.DispatchCompute((crk::tiles_across(now.w_) + 7) / 8, (crk::tiles_down(now.h_) + 1) / 2, 1);
    g.MemoryBarrier(kStorageBarrier | kBufferBarrier);
    const Prices at{next ? next->price : 0, kNear, next ? least_of(next->price) : 0};
    if (next) {
        measure(now, *next, at.least);
        code_at(now, *next, at);
    }
    if (!wait() || !get(kMarks, sent_.size() * 4, sent_.data()))
        return false;
    any->assign(sent_.begin() + (long)words, sent_.begin() + 2 * (long)words);
    past->assign(sent_.begin() + 2 * (long)words, sent_.end());
    stats_.compared++;
    if (next) {
        bool far = false;
        if (!take(now, *next, at, &ahead_coded_, &far))
            return false;
        ahead_job_.marks.assign(sent_.begin(), sent_.begin() + (long)words);
        ahead_at_ = at;
        ahead_ = far ? nullptr : &now;
    }
    return true;
}

/* The coder's buffers, and its counts from nothing. */
void TileGpu::reserve_coder(const GpuPicture &p, const Job &job)
{
    const size_t tiles = (size_t)crk::tiles_across(p.w_) * crk::tiles_down(p.h_);
    reserve(kQuarters, tiles * 4 * 48, kDynamicCopy);
    reserve(kLists, tiles * 4 * 8 * 8, kDynamicCopy);
    reserve(kOut, tiles * 4 + job.limit, kDynamicRead);
    clear_counts();
}

void TileGpu::clear_counts()
{
    const Counts c{};
    reserve(kCounts, sizeof c, kDynamicRead);
    gl_->BufferSubData(kStorage, 0, sizeof c, &c);
}

void TileGpu::pass(unsigned program, const GpuPicture &p, const Job &job, const Prices &at, uint32_t x, uint32_t y)
{
    GlApi &g = *gl_;
    use(program, p, nullptr);
    g.Uniform1f(1, at.middle);
    g.Uniform1f(3, at.step);
    g.Uniform1f(6, at.least);
    g.Uniform1i(2, (int)job.limit);
    g.Uniform2f(8, job.fair_price, job.least_price);
    g.DispatchCompute(x, y, 1);
    g.MemoryBarrier(kStorageBarrier | kBufferBarrier);
}

void TileGpu::measure(const GpuPicture &p, const Job &job, float least)
{
    pass(programs_[padded(p.w_, p.h_)].measure, p, job, Prices{0, 0, least}, (crk::tiles_across(p.w_) * 2 + 7) / 8,
         crk::tiles_down(p.h_));
}

void TileGpu::count(const GpuPicture &p, const Job &job, const Prices &at)
{
    pass(programs_[padded(p.w_, p.h_)].count, p, job, at, (crk::tiles_across(p.w_) + 7) / 8,
         (crk::tiles_down(p.h_) + 1) / 2);
}

/* The measured tiles coded at the price of those at offers that fits. */
void TileGpu::code_at(const GpuPicture &p, const Job &job, const Prices &at)
{
    const Programs &run = programs_[padded(p.w_, p.h_)];
    const uint32_t tw = crk::tiles_across(p.w_), th = crk::tiles_down(p.h_);
    count(p, job, at);
    pass(run.choose, p, job, at, (tw + 7) / 8, (th + 1) / 2);
    pass(run.code, p, job, at, (tw * th * 4 + 15) / 16, 1);
}

int TileGpu::pick_for(const Counts &c, size_t limit)
{
    int k = kSteps - 1;
    while (k > 0 && c.bytes[k - 1] <= (int64_t)limit)
        k--;
    return k;
}

/* The price is far from the last one, and not among those tried round it. */
bool TileGpu::far_from(const Counts &c, const Prices &at, size_t limit)
{
    return at.step == kNear && ((c.pick == kSteps - 1 && c.bytes[0]) ||
                                (c.pick == 0 && at.middle > crk::kBestTilePrice && (size_t)c.used * 8 < limit));
}

/* What code_at() made, once it was waited for; nothing when *far. */
bool TileGpu::take(const GpuPicture &p, const Job &job, const Prices &at, Coded *out, bool *far)
{
    Counts &c = counts_;
    if (!get(kCounts, sizeof c, &c))
        return false;
    *far = far_from(c, at, job.limit);
    if (*far)
        return true;
    if (c.used < 0 || (size_t)c.used * 4 > job.limit)
        return fail("it coded more than it was asked to");
    const size_t tiles = (size_t)crk::tiles_across(p.w_) * crk::tiles_down(p.h_);
    out_.resize(tiles + (size_t)c.used);
    if (!get(kOut, out_.size() * 4, out_.data()))
        return false;
    if (gl_->GetError())
        return fail("GL reported an error");
    out->headers = out_.data();
    out->data = reinterpret_cast<const uint8_t *>(out_.data() + tiles);
    out->bytes = (size_t)c.used * 4;
    out->price = price_at(at.middle, at.step, c.pick);
    out->fair = (size_t)c.bytes[kSteps];
    out->least = (size_t)c.bytes[kSteps + 1];
    stats_.coded++;
    return true;
}

bool TileGpu::code(const GpuPicture &p, const Job &job, Coded *out)
{
    const bool had = ahead_ == &p && ahead_job_.price == job.price && ahead_job_.fair_price == job.fair_price &&
                     ahead_job_.least_price == job.least_price && ahead_job_.marks == job.marks &&
                     pick_for(counts_, job.limit) == counts_.pick && !far_from(counts_, ahead_at_, job.limit);
    ahead_ = nullptr;
    if (had) {
        *out = ahead_coded_;
        stats_.ahead++;
        return true;
    }
    if (!current())
        return false;
    reserve_coder(p, job);
    reserve(kMarks, 3 * job.marks.size() * 4, kDynamicDraw);
    gl_->BufferSubData(kStorage, 0, (long)job.marks.size() * 4, job.marks.data());
    bool far = job.price <= 0;
    if (!far) {
        const Prices at{job.price, kNear, least_of(job.price)};
        measure(p, job, at.least);
        code_at(p, job, at);
        if (!wait() || !take(p, job, at, out, &far))
            return false;
        if (!far)
            return true;
        clear_counts();
    }
    /* Measured for any price, then the octave it is in. */
    Counts c;
    measure(p, job, crk::kBestTilePrice);
    count(p, job, Prices{kSeekFrom, kSeek, crk::kBestTilePrice});
    if (!wait() || !get(kCounts, sizeof c, &c))
        return false;
    const Prices at{price_at(kSeekFrom, kSeek, pick_for(c, job.limit)), kSeekNear, crk::kBestTilePrice};
    clear_counts();
    code_at(p, job, at);
    return wait() && take(p, job, at, out, &far);
}

}  // namespace crs
