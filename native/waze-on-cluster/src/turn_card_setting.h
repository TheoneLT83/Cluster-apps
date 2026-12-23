// SPDX-License-Identifier: GPL-3.0-or-later
/* The turn cards on the cluster during a route: "none" (neither ours nor
 * BMW's turn box), "off" (BMW's turn box alone, ours not drawn), "bottom"
 * (ours under the phone's own UI) or "top" (ours at the top); with ours,
 * BMW's turn box is held hidden (main.cpp: the map's guide hold). The app's
 * choice, saved in the state file, which the app's setting writes
 * ({"cmd":"turn_card","mode":...} on the control socket), wherever the map
 * comes from. Without one, turn_card in the configuration over CarPlay's
 * map, and none over Android Auto's, which draws a turn card of its own.
 * "phone": on CarPlay, where the phone's full layout is available, the map
 * app draws its own card (as none: neither ours nor BMW's); the overlay
 * choice is kept for Android Auto and builds without that layout.
 * Another value in either, or a state file that does not read, counts as
 * off, with a warning. The state file is written whole and renamed into
 * place; one that cannot be written leaves the choice in effect until the
 * service stops, with a warning. */
#ifndef WOC_TURN_CARD_SETTING_H
#define WOC_TURN_CARD_SETTING_H

#include <string>
#include <stdint.h>

namespace woc {

class TurnCardSetting {
public:
    enum Mode { Off, Bottom, Top, None };

    /* conf: turn_card's value; state_path: the app's choice. */
    TurnCardSetting(const std::string &conf, const std::string &state_path);
    ~TurnCardSetting();
    TurnCardSetting(const TurnCardSetting &) = delete;
    TurnCardSetting &operator=(const TurnCardSetting &) = delete;
    /* Where the card goes now. */
    Mode mode() const { return phone() ? None : saved_ ? saved_mode_ : android_auto_ ? None : conf_mode_; }
    /* Whether ours is drawn (bottom or top). */
    bool ours() const { return mode() == Bottom || mode() == Top; }
    /* Whether BMW's turn box is held hidden during a route (all but off). */
    bool hides_bmw() const { return mode() != Off; }
    const char *name() const;
    bool offers_phone() const { return !android_auto_ && phone_layout_; }
    bool phone() const { return offers_phone() && phone_; }
    /* The app's choice, "none", "off", "bottom", "top" or, on CarPlay,
     * "phone"; false for any other value, nothing changed. */
    bool set(const std::string &value);
    unsigned size_pct() const { return size_pct_; }
    /* The owner's size, "75".."150" (%) in steps of 5: at once, and saved
     * 500 ms after the last change, in state_path + ".size" (an earlier
     * version reads state_path whole). */
    bool set_size(const std::string &value, int64_t now);
    /* Saves a size whose time has come. */
    void tick(int64_t now);
    /* True when a change of map or available layouts changes the overlay. */
    bool set_projection(bool aa, bool phone_layout);

private:
    void flush_size();
    std::string path_;
    Mode conf_mode_ = Off, saved_mode_ = Off;
    bool saved_ = false;
    bool android_auto_ = false;
    bool phone_layout_ = false, phone_ = false;
    unsigned size_pct_ = 100;
    unsigned saved_size_pct_ = 100;
    bool size_dirty_ = false;
    int64_t size_save_at_ = 0;
};

}  // namespace woc

#endif
