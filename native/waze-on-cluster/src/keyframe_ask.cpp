// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "keyframe_ask.h"

#include <algorithm>
#include <cerrno>
#include <cstdio>
#include <cstring>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

namespace woc {

namespace {

/* The wait after the first, second and third request; kSteadyMs after
 * those. */
const int64_t kBackoffMs[] = {2000, 4000, 8000};
const int64_t kConnectionPollToleranceMs = 2000;

}  // namespace

KeyframeAsk::Ask KeyframeAsk::first_frame(int64_t now_ms, bool carplay, int64_t last_frame_ms, bool retry,
                                        std::string *line)
{
    if (!carplay) {
        if (connected_ms_ >= 0)
            disconnected_frame_ms_ = last_frame_ms;
        connected_ms_ = -1;
        first_showuis_ = 0;
        first_frame_seen_ = false;
        return None;
    }
    if (connected_ms_ < 0)
        connected_ms_ = now_ms;
    if (!first_frame_seen_ && last_frame_ms > disconnected_frame_ms_ &&
        last_frame_ms >= connected_ms_ - kConnectionPollToleranceMs) {
        /* a frame can come just before the poll sees the connection */
        first_frame_seen_ = true;
        if (first_showuis_)
            *line = "waze: first CarPlay map frame received " + std::to_string((now_ms - connected_ms_) / 1000) +
                    " s after connection";
    }
    if (!retry || first_frame_seen_ || now_ms - connected_ms_ < kFirstFrameWaitMs ||
        first_showuis_ >= kShowUiMax || (first_showui_ms_ >= 0 && now_ms - first_showui_ms_ < kShowUiGapMs) ||
        (last_ms_ >= 0 && now_ms - last_ms_ < kMinGapMs))
        return None;

    ++first_showuis_;
    first_showui_ms_ = last_ms_ = now_ms;
    *line = "waze: still waiting for the first CarPlay map frame after " +
            std::to_string((now_ms - connected_ms_) / 1000) + " s: requesting the cluster stream again (attempt " +
            std::to_string(first_showuis_) + ")";
    return ShowUi;
}

KeyframeAsk::Ask KeyframeAsk::sample(int64_t now_ms, bool lost, bool carplay, int64_t last_frame_ms, std::string *line,
                                    bool wants_map, bool torn)
{
    line->clear();
    const Ask startup = first_frame(now_ms, carplay, last_frame_ms, wants_map && !lost, line);
    if (lost && !was_lost_ && episode_)
        next_ms_ = std::min(next_ms_, now_ms + kMinGapMs);   /* torn until now */
    was_lost_ = lost;
    if (!(lost || torn) || !carplay) {
        if (episode_) {
            const bool back = last_frame_ms >= episode_ms_;
            if (asks_ && !resumed_ && line->empty()) {
                char l[160];
                std::snprintf(l, sizeof l, "waze: %s %lld s after the first of %u keyframe requests",
                              back ? "the picture is back" : !carplay ? "CarPlay's cluster stream ended" : "a keyframe arrived",
                              (long long)((now_ms - start_ms_) / 1000), asks_);
                *line = l;
            }
            back_ms_ = back && carplay ? now_ms : -1;
        }
        episode_ = false;
        return startup;
    }
    if (!episode_) {
        episode_ = true;
        episode_ms_ = now_ms;
        resumed_ = asks_ && back_ms_ >= 0 && now_ms - back_ms_ < kSettleMs;
        if (!resumed_) {
            start_ms_ = next_ms_ = now_ms;
            asks_ = showuis_ = 0;
            showui_ms_ = -1;
        }
    }
    if (now_ms < next_ms_ || (last_ms_ >= 0 && now_ms - last_ms_ < kMinGapMs))
        return None;
    Ask a = Keyframe;
    if (lost && now_ms - start_ms_ >= kShowUiAfterMs && showuis_ < kShowUiMax &&
        (showui_ms_ < 0 || now_ms - showui_ms_ >= kShowUiGapMs)) {
        a = ShowUi;
        showuis_++;
        showui_ms_ = now_ms;
    }
    next_ms_ = now_ms + (!lost && asks_ + 1 >= kTornAsks ? kTornGapMs : asks_ < sizeof kBackoffMs / sizeof kBackoffMs[0] ? kBackoffMs[asks_] : kSteadyMs);
    asks_++;
    last_ms_ = now_ms;
    if (asks_ == 1)
        *line = std::string("waze: ") + (lost ? "the picture is lost" : "packets were lost") +
                " on CarPlay's cluster stream: asking the phone for a keyframe";
    else if (a == ShowUi)
        *line = "waze: no picture " + std::to_string((now_ms - start_ms_) / 1000) + " s after " +
                std::to_string(asks_ - 1) + " keyframe requests: the cluster display's ShowUI sent again";
    return a;
}

std::string KeyframeAsk::request_text(Ask a, uint64_t seq)
{
    return std::string(a == ShowUi ? "showui " : "keyframe ") + std::to_string((unsigned long long)seq) + "\n";
}

const char *const kKeyframeRequest = "/run/waze-on-cluster/keyframe/request";

bool make_request_folder(const std::string &path, std::string *err)
{
    const std::string::size_type slash = path.find_last_of('/');
    if (slash == std::string::npos || slash == 0) {
        *err = path + ": not an absolute path in a folder";
        return false;
    }
    const std::string dir = path.substr(0, slash);
    /* carplay's user reads the request: the folder 0755 whatever the umask */
    if (mkdir(dir.c_str(), 0755) == 0 ? chmod(dir.c_str(), 0755) != 0 : errno != EEXIST) {
        *err = dir + ": " + std::strerror(errno);
        return false;
    }
    return true;
}

bool write_request(const std::string &path, const std::string &text, std::string *err)
{
    if (!make_request_folder(path, err))
        return false;
    const std::string tmp = path + ".tmp";
    const int fd = open(tmp.c_str(), O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC | O_NOFOLLOW, 0644);
    if (fd < 0) {
        *err = tmp + ": " + std::strerror(errno);
        return false;
    }
    const bool wrote = fchmod(fd, 0644) == 0 && write(fd, text.data(), text.size()) == (ssize_t)text.size();
    const int werr = errno;
    if (close(fd) != 0 || !wrote) {
        *err = tmp + ": " + std::strerror(wrote ? errno : werr);
        unlink(tmp.c_str());
        return false;
    }
    if (rename(tmp.c_str(), path.c_str()) != 0) {
        *err = path + ": " + std::strerror(errno);
        unlink(tmp.c_str());
        return false;
    }
    return true;
}

}  // namespace woc
