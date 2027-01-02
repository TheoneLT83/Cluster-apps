// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
#include "alt_screen.h"

#include <cstdio>
#include <cstdlib>
#include <cstring>

namespace woc {

namespace {

/* Whether a row is an established connection on port, and its owner.
 * sl local_address rem_address st tx:rx tr:when retrnsmt uid ... */
bool alt_screen_line(const char *line, uint16_t port, unsigned long *owner)
{
    if (!std::strstr(line, " 01 "))
        return false;
    const char *p = line;
    while (*p == ' ' || *p == '\t')
        p++;
    while (*p && *p != ' ' && *p != '\t')
        p++;
    while (*p == ' ' || *p == '\t')
        p++;
    const char *colon = nullptr;
    while (*p && *p != ' ' && *p != '\t') {
        if (*p == ':')
            colon = p;
        p++;
    }
    if (!colon || colon + 1 >= p || std::strtoul(colon + 1, nullptr, 16) != port)
        return false;
    char st[8];
    if (std::sscanf(p, " %*s %7s %*s %*s %*s %lu", st, owner) != 2)
        return false;
    return st[0] == '0' && st[1] == '1' && st[2] == '\0';
}

}  // namespace

bool alt_screen_in(const std::string &table, uint16_t port, uint32_t uid)
{
    const char *p = table.c_str();
    const char *nl = std::strchr(p, '\n');
    if (!nl)
        return false;
    p = nl + 1;
    char buf[256];
    unsigned long owner = 0;
    while (*p) {
        const char *end = std::strchr(p, '\n');
        const size_t n = end ? (size_t)(end - p) : std::strlen(p);
        const size_t copy = n < sizeof buf - 1 ? n : sizeof buf - 1;
        std::memcpy(buf, p, copy);
        buf[copy] = '\0';
        if (alt_screen_line(buf, port, &owner) && owner == uid)
            return true;
        if (!end)
            break;
        p = end + 1;
    }
    return false;
}

std::string tcp_changes(const std::string &path)
{
    FILE *f = path.empty() ? nullptr : std::fopen(path.c_str(), "r");
    if (!f)
        return "";
    char line[512], v[5][24];
    bool values = false;
    std::string out;
    while (out.empty() && std::fgets(line, sizeof line, f)) {
        if (std::strncmp(line, "Tcp: ", 5) != 0)
            continue;
        if (values && std::sscanf(line, "Tcp: %*s %*s %*s %*s %23s %23s %23s %23s %23s", v[0], v[1], v[2], v[3], v[4]) == 5)
            for (const char *n : v)
                out += std::string(n) + " ";
        values = true;   /* the names come first */
    }
    std::fclose(f);
    return out;
}

AltScreen::AltScreen(uint16_t port, uint32_t uid, std::vector<std::string> tables, std::string counters)
    : counters_(std::move(counters)), port_(port), uid_(uid), tables_(std::move(tables))
{
}

bool StreamLiveness::live(AltScreen::State alt, int64_t last_frame_ms, int64_t now_ms)
{
    if (connected_ && alt != AltScreen::Connected)
        ended_ms_ = now_ms;
    connected_ = alt == AltScreen::Connected;
    if (connected_)
        return true;
    return last_frame_ms >= 0 && now_ms - last_frame_ms <= stall_ms_ &&
           (ended_ms_ < 0 || last_frame_ms > ended_ms_ + 1000);
}

AltScreen::State AltScreen::read()
{
    /* Before the tables: what changes meanwhile shows the next time. */
    const std::string now = tcp_changes(counters_);
    if (now.empty() || now != seen_ || again_ || ++stood_ >= kStands) {
        last_ = look();
        stood_ = 0;
    }
    seen_ = now;
    return last_;
}

AltScreen::State AltScreen::look()
{
    bool readable = false;
    char buf[256];
    unsigned long owner = 0;
    again_ = false;
    for (const std::string &path : tables_) {
        FILE *f = std::fopen(path.c_str(), "r");
        if (!f)
            continue;
        readable = true;
        bool header = true, found = false;
        while (std::fgets(buf, sizeof buf, f)) {
            if (!std::strchr(buf, '\n')) {
                int c;
                while ((c = std::fgetc(f)) != EOF && c != '\n') {
                }
            }
            if (header) {
                header = false;
                continue;
            }
            if (!alt_screen_line(buf, port_, &owner))
                continue;
            if (owner == uid_) {
                found = true;
                break;
            }
            again_ = true;
        }
        std::fclose(f);
        if (found)
            return Connected;
    }
    again_ = again_ || !readable;
    return readable ? Absent : Unknown;
}

}  // namespace woc
