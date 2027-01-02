// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
// Stands in for the HMI: a class of the speed-lock service's name, its two
// test-mode setters side by side in the vtable, one object on the heap.
//   fake_hmi <mode> <process name>   mode --late: the object is made on the line "make"
// Each input line is answered with "<others flag> <video flag>".
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <sys/prctl.h>

struct Service {
    virtual ~Service() {}
    virtual int lock() { return 0; }
    virtual void setSpeedlockTestmodeActive(bool) = 0;
    virtual void setVideoSpeedlockTestmodeActive(bool) = 0;
    virtual int video() { return 0; }
};
struct ControlPort { virtual ~ControlPort() {} virtual void passenger(bool) {} };
struct VehiclePort { virtual ~VehiclePort() {} virtual void speed(unsigned short) {} };

class CHmiSpeedlockService : public Service, public ControlPort, public VehiclePort {
public:
    void setSpeedlockTestmodeActive(bool) override;
    void setVideoSpeedlockTestmodeActive(bool) override;
    char state[0x5d] = {};
    bool others = false;    // 0x75
    bool videoFlag = false; // 0x76
};

// The setters' code as the HMI's compiler writes `if (flag != on) { flag = on; update(); }`.
#define SETTER(offset) \
    __asm__("push %rbp\n mov %rsp,%rbp\n cmp %sil," offset "(%rdi)\n je 1f\n pop %rbp\n mov %sil," offset "(%rdi)\n ret\n 1: pop %rbp\n ret")
__attribute__((naked)) void CHmiSpeedlockService::setSpeedlockTestmodeActive(bool) { SETTER("0x75"); }
__attribute__((naked)) void CHmiSpeedlockService::setVideoSpeedlockTestmodeActive(bool) { SETTER("0x76"); }

int main(int argc, char **argv) {
    const char *mode = argc > 1 ? argv[1] : "";
    prctl(PR_SET_PTRACER, PR_SET_PTRACER_ANY, 0, 0, 0);   // the daemon is not its parent
    prctl(PR_SET_NAME, argc > 2 ? argv[2] : "fake_hmi");
    setvbuf(stdout, nullptr, _IOLBF, 0);
    void *pad = malloc(5 << 20);
    char *small = static_cast<char *>(malloc(100000));
    CHmiSpeedlockService *s = strcmp(mode, "") ? nullptr : new CHmiSpeedlockService;
    if (!pad || !small) return 1;
    puts("ready");
    char line[32];
    while (fgets(line, sizeof line, stdin)) {
        if (!strncmp(line, "make", 4) && !s) s = new CHmiSpeedlockService;
        printf("%d %d\n", s ? s->others : -1, s ? s->videoFlag : -1);
    }
    return 0;
}
