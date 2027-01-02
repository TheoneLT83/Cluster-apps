// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* A stand-in for the unit's video driver (va_api.h), its kernel memory
 * (gem_memory.h) and the streams it decodes, for the decoder on the host.
 *
 * Its streams are real H.264 down to the slice headers; a slice's data is
 * one byte, the picture's content, and a picture decodes to every luma and
 * chroma byte equal to it. Surfaces are files in memory. The scaler takes
 * the nearest sample.
 *
 * Every call that matters goes to `calls`, in order:
 *   "context WxH"            the video engine set up for pictures of a size
 *   "surfaces N WxH"         made; "surfaces N WxH linear" over memory of
 *                            the CPU's
 *   "decode C"               a picture of content C
 *   "scale X,Y,W,H WxH"      a part of a surface made at a size in another
 *                            tiled one
 *   "copy WxH"               the same size into a linear one
 *   "overwritten"            a decode into a surface it refers to
 * and each picture's references to `refs`, when `keep_refs`: a line "pic POC
 * FRAME_NUM", then one a slice, "FIRST_MB P|B|I [L0 POC...] [L1 POC...]",
 * x an invalid entry. */
#ifndef WOC_FAKE_VA_H
#define WOC_FAKE_VA_H

#include <stdint.h>
#include <string>
#include <vector>

namespace fake_va {

extern std::vector<std::string> calls;
int count(const std::string &s);
/* How many entries of calls start with s. */
int count_prefix(const std::string &s);

/* Surfaces there are now, those over the CPU's memory left out. */
int tiled();

extern bool keep_refs;
extern std::vector<std::string> refs;

/* The next `times` scaler runs or decodes fail, after `after` good ones. */
struct Fault {
    int after = 0, times = 0;
};
extern Fault scale_fault, decode_fault;
/* The video engine cannot be set up; no surfaces can be made; none that are shared (their handles); no look at
 * one; the picture of this content has errors. */
extern bool refuse_context, refuse_surfaces, refuse_shared, blind;
extern uint8_t damaged;
/* Every picture but one of content 127 has something in it: the left half
 * of its upper rows light. */
extern bool patterned;

/* A NAL unit's payload, bit by bit, then as one behind a start code. */
class Writer {
public:
    Writer &u(int n, uint32_t v);
    Writer &ue(uint32_t v);
    Writer &se(int32_t v);
    /* header: the NAL unit's first byte; ends with the stop bit. */
    std::string nal(uint8_t header);
    /* Aligned with ones, then the slice's data. */
    std::string slice(uint8_t header, uint8_t content);

private:
    std::string bytes_;
    int bits_ = 0;
};

/* The stream's SPS ("1088x480") and PPS. refs: max_num_ref_frames;
 * poc_type 0 for streams with B frames. */
std::string parameter_sets(const char *size, unsigned refs = 1, unsigned poc_type = 2);

/* An access unit: the SPS and PPS when sps is a size, then an IDR slice
 * (idr) or a P slice whose picture is content (1-127). Its frame_num
 * follows the last one's. */
std::string access_unit(const char *sps, bool idr, uint8_t content);
/* A frame lost: the next access_unit's frame_num goes one further. */
void lose_frame();

}  // namespace fake_va

#endif
