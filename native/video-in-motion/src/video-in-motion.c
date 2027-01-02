// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
/* video-in-motion: keeps the HMI's two speed locks off in motion, as the
 * owner chose in the app (README.md).
 *
 * The HMI has one speed-lock service (CHmiSpeedlockService) with a lock for
 * video and one for everything else, and a test-mode flag for each that
 * holds its lock off. This daemon finds the service in the running HMI and
 * writes those two flags; the HMI applies them at the next speed, gear or
 * brake signal. Nothing of the HMI's code or files is changed.
 *
 *   video-in-motion [-p <process>] [-s <socket>] [-d <state folder>]
 *
 * Socket: newline-delimited JSON (README.md, "Socket"). */
#define _GNU_SOURCE
#include <dirent.h>
#include <elf.h>
#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <poll.h>
#include <signal.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>

#define SERVICE "CHmiSpeedlockService"
#define RTTI_NAME "20" SERVICE          /* the Itanium ABI's name of the class */
#define SERVICE_LIB "libhmispeedlock.so" /* holds the class on older firmware; else the HMI itself does */
#define APP_GROUP "tm_oap_app"
#define MAX_MAPS 8192
#define MAX_CLIENTS 4
#define MAX_LINE 256
#define MAX_SLOTS 32
#define CHUNK (1u << 20)
#define RETRY_MS 2000
#define RETRIES 60                       /* two minutes for the HMI to create the service */

enum { VIDEO, OTHERS, LOCKS };
static const char *const KEY[LOCKS] = { "video", "others" };

enum state { STARTING, ACTIVE, UNSUPPORTED };
static const char *const STATE[] = { "starting", "active", "unsupported" };

struct map { uint64_t start, end, off; char perms[5]; char path[256]; };
struct client { int fd; size_t len; char line[MAX_LINE]; };

static const char *process = "HmiMain3D";
static const char *sock_path = "/dev/shm/video-in-motion/control.sock";
static const char *state_dir = "/var/opt/video-in-motion";

static int want[LOCKS] = { 1, 0 };       /* video on, the other locks BMW's */
static enum state state = STARTING;
static volatile sig_atomic_t stopping;

static int mem = -1;                     /* /proc/<HMI>/mem: bound to that process, whatever its pid becomes */
static struct map *maps;
static size_t nmaps;
static uint64_t vtable, vtable2;         /* the service's own and its first further base's */
static uint8_t flag_off[LOCKS];
static uint64_t object;
static struct client clients[MAX_CLIENTS];

static void say(const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    vfprintf(stderr, fmt, ap);
    va_end(ap);
    fputc('\n', stderr);
}

/* ---- the HMI's memory ---- */
static int rd(uint64_t at, void *buf, size_t n) {
    return pread(mem, buf, n, (off_t)at) == (ssize_t)n;
}

static pid_t find_process(void) {
    DIR *d = opendir("/proc");
    struct dirent *e;
    pid_t found = -1;
    while (d && found < 0 && (e = readdir(d))) {
        char p[300], comm[32] = "";
        pid_t pid = (pid_t)atoi(e->d_name);
        if (pid <= 0) continue;
        snprintf(p, sizeof p, "/proc/%d/comm", pid);
        FILE *f = fopen(p, "r");
        if (!f) continue;
        if (fgets(comm, sizeof comm, f)) comm[strcspn(comm, "\n")] = 0;
        fclose(f);
        if (!strcmp(comm, process)) found = pid;
    }
    if (d) closedir(d);
    return found;
}

static int read_maps(pid_t pid) {
    char p[64], line[512];
    snprintf(p, sizeof p, "/proc/%d/maps", pid);
    FILE *f = fopen(p, "r");
    if (!f) return 0;
    nmaps = 0;
    while (nmaps < MAX_MAPS && fgets(line, sizeof line, f)) {
        struct map *m = &maps[nmaps];
        unsigned long s, e, o;
        m->path[0] = 0;
        if (sscanf(line, "%lx-%lx %4s %lx %*s %*s %255[^\n]", &s, &e, m->perms, &o, m->path) >= 4) {
            m->start = s; m->end = e; m->off = o;
            nmaps++;
        }
    }
    fclose(f);
    return nmaps > 0;
}

/* The first mapping of the file that holds the class: the library, or the program itself. */
static const struct map *module_start(pid_t pid) {
    char link[64], exe[256] = "";
    const struct map *program = NULL;
    snprintf(link, sizeof link, "/proc/%d/exe", pid);
    if (readlink(link, exe, sizeof exe - 1) < 0) return NULL;
    for (size_t i = 0; i < nmaps; i++) {
        const char *b = strrchr(maps[i].path, '/');
        if (!b || maps[i].off != 0) continue;
        if (!strcmp(b + 1, SERVICE_LIB)) return &maps[i];
        if (!program && !strcmp(maps[i].path, exe)) program = &maps[i];
    }
    return program;
}

/* A section of the module's file: where the process has it, and a copy of it. */
struct section { uint64_t at, size; uint8_t *data; };

static int load_section(pid_t pid, const struct map *m, const char *name, struct section *out) {
    char p[400];
    Elf64_Ehdr eh;
    int ok = 0;
    snprintf(p, sizeof p, "/proc/%d/root%s", pid, m->path);
    int fd = open(p, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return 0;
    if (pread(fd, &eh, sizeof eh, 0) == (ssize_t)sizeof eh && !memcmp(eh.e_ident, ELFMAG, SELFMAG) &&
        eh.e_ident[EI_CLASS] == ELFCLASS64 && eh.e_shentsize == sizeof(Elf64_Shdr) &&
        eh.e_phentsize == sizeof(Elf64_Phdr) && eh.e_shstrndx < eh.e_shnum) {
        uint64_t bias = m->start;
        for (int i = 0; i < eh.e_phnum; i++) {
            Elf64_Phdr ph;
            if (pread(fd, &ph, sizeof ph, (off_t)(eh.e_phoff + (uint64_t)i * sizeof ph)) != (ssize_t)sizeof ph) break;
            if (ph.p_type == PT_LOAD && ph.p_offset == 0) { bias = m->start - ph.p_vaddr; break; }
        }
        Elf64_Shdr names, sh;
        if (pread(fd, &names, sizeof names, (off_t)(eh.e_shoff + (uint64_t)eh.e_shstrndx * sizeof names)) == (ssize_t)sizeof names) {
            for (int i = 0; i < eh.e_shnum && !ok; i++) {
                char n[32] = "";
                if (pread(fd, &sh, sizeof sh, (off_t)(eh.e_shoff + (uint64_t)i * sizeof sh)) != (ssize_t)sizeof sh) break;
                if (pread(fd, n, sizeof n - 1, (off_t)(names.sh_offset + sh.sh_name)) <= 0 || strcmp(n, name)) continue;
                out->at = bias + sh.sh_addr;
                out->size = sh.sh_size;
                out->data = sh.sh_size && sh.sh_size < (256u << 20) ? malloc(sh.sh_size) : NULL;
                ok = out->data && rd(out->at, out->data, out->size);
                break;
            }
        }
    }
    close(fd);
    return ok;
}

static uint64_t u64(const uint8_t *p) {
    uint64_t v;
    memcpy(&v, p, sizeof v);
    return v;
}

/* void set(bool on) { if (flag != on) { flag = on; ...: the flag's offset in the
 * object, or -1 for any other function. */
static int setter_offset(const uint8_t *c) {
    static const uint8_t frame[] = { 0x55, 0x48, 0x89, 0xe5 };      /* push rbp; mov rbp, rsp */
    if (!memcmp(c, frame, sizeof frame)) c += sizeof frame;
    if (c[0] != 0x40 || c[1] != 0x38 || c[2] != 0x77 || c[4] != 0x74) return -1;  /* cmp [rdi+N], sil; je */
    int off = c[3];
    c += 6;
    if (*c == 0x5d) c++;                                            /* pop rbp */
    return c[0] == 0x40 && c[1] == 0x88 && c[2] == 0x77 && c[3] == off ? off : -1; /* mov [rdi+N], sil */
}

/* The class by its type information: its name, the type info that points to
 * the name, the vtables that point to the type info, and the two flags from
 * the vtable's two setters (the other locks' first, then video's). */
static int find_class(pid_t pid) {
    const struct map *m = module_start(pid);
    if (!m) return 0;
    struct section ro = { 0, 0, NULL }, rel = { 0, 0, NULL };
    uint64_t name = 0, type = 0, first = 0, second = 0;
    int ok = 0, names = 0, types = 0, firsts = 0, seconds = 0;
    if (!load_section(pid, m, ".rodata", &ro) || !load_section(pid, m, ".data.rel.ro", &rel)) goto out;
    for (uint8_t *p = ro.data, *end = ro.data + ro.size; (p = memmem(p, (size_t)(end - p), RTTI_NAME, sizeof RTTI_NAME)); p++) {
        if (p == ro.data || p[-1] == 0) { name = ro.at + (uint64_t)(p - ro.data); names++; }
    }
    if (names != 1) goto out;
    for (uint64_t i = 8; i + 8 <= rel.size; i += 8)
        if (u64(rel.data + i) == name) { type = rel.at + i - 8; types++; }
    if (types != 1) goto out;
    for (uint64_t i = 8; i + 16 <= rel.size; i += 8) {
        if (u64(rel.data + i) != type) continue;
        int64_t top = (int64_t)u64(rel.data + i - 8);               /* the base's offset in the object */
        if (top == 0) { first = i + 8; firsts++; }
        if (top == -8) { second = i + 8; seconds++; }
    }
    if (firsts != 1 || seconds != 1) goto out;
    int last = -1, found = 0;
    for (int s = 0; s < MAX_SLOTS && first + (uint64_t)s * 8 + 8 <= rel.size; s++) {
        uint8_t code[24];
        uint64_t fn = u64(rel.data + first + (uint64_t)s * 8);
        if (!rd(fn, code, sizeof code)) break;                      /* the vtable's end */
        int off = setter_offset(code);
        if (off < 0) continue;
        if (found == 0) flag_off[OTHERS] = (uint8_t)off;
        else if (found == 1 && s == last + 1 && off == flag_off[OTHERS] + 1) flag_off[VIDEO] = (uint8_t)off;
        else goto out;
        last = s;
        found++;
    }
    if (found != 2) goto out;
    vtable = rel.at + first;
    vtable2 = rel.at + second;
    ok = 1;
out:
    free(ro.data);
    free(rel.data);
    return ok;
}

static int is_service(uint64_t at) {
    uint64_t v[2];
    uint8_t f[2];
    return rd(at, v, sizeof v) && v[0] == vtable && v[1] == vtable2 &&
        rd(at + flag_off[OTHERS], f, sizeof f) && f[0] <= 1 && f[1] <= 1;
}

/* The one service object, in the HMI's heap. */
static int find_object(void) {
    static uint8_t buf[CHUNK + 8];
    for (int heap = 1; heap >= 0; heap--) {
        for (size_t i = 0; i < nmaps; i++) {
            const struct map *m = &maps[i];
            if (strncmp(m->perms, "rw", 2) || (heap ? strcmp(m->path, "[heap]") : m->path[0])) continue;
            uint64_t hit = 0;
            int hits = 0;
            for (uint64_t at = m->start; at < m->end; at += CHUNK) {
                ssize_t n = pread(mem, buf, sizeof buf, (off_t)at);
                for (ssize_t o = 0; o + 16 <= n && o < (ssize_t)CHUNK; o += 8)
                    if (u64(buf + o) == vtable && is_service(at + (uint64_t)o)) { hit = at + (uint64_t)o; hits++; }
            }
            if (hits == 1) { object = hit; return 1; }
            if (hits > 1) return 0;
        }
    }
    return 0;
}

static int write_flag(int lock, int on) {
    uint8_t v = (uint8_t)on;
    return object && is_service(object) && pwrite(mem, &v, 1, (off_t)(object + flag_off[lock])) == 1;
}

/* ---- the saved choice ---- */
static void load_settings(void) {
    char p[300], line[64];
    snprintf(p, sizeof p, "%s/settings", state_dir);
    FILE *f = fopen(p, "r");
    if (!f) return;
    while (fgets(line, sizeof line, f))
        for (int l = 0; l < LOCKS; l++) {
            size_t n = strlen(KEY[l]);
            if (!strncmp(line, KEY[l], n) && line[n] == '=' && (line[n + 1] == '0' || line[n + 1] == '1')) want[l] = line[n + 1] - '0';
        }
    fclose(f);
}

static int save_settings(const int *v) {
    char p[300], t[310], text[64];
    snprintf(p, sizeof p, "%s/settings", state_dir);
    snprintf(t, sizeof t, "%s.new", p);
    int n = snprintf(text, sizeof text, "%s=%d\n%s=%d\n", KEY[VIDEO], v[VIDEO], KEY[OTHERS], v[OTHERS]);
    int fd = open(t, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    if (fd < 0) return 0;
    int ok = write(fd, text, (size_t)n) == n && fsync(fd) == 0;
    ok = close(fd) == 0 && ok && rename(t, p) == 0;
    if (!ok) { unlink(t); return 0; }
    int d = open(state_dir, O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    if (d >= 0) { fsync(d); close(d); }
    return 1;
}

/* ---- the app's socket ---- */
static int make_dir_of(const char *path) {
    char d[200];
    snprintf(d, sizeof d, "%s", path);
    char *s = strrchr(d, '/');
    if (!s || s == d) return 1;
    *s = 0;
    return mkdir(d, 0755) == 0 || errno == EEXIST;
}

static int listen_socket(void) {
    struct sockaddr_un a = { .sun_family = AF_UNIX };
    if (strlen(sock_path) >= sizeof a.sun_path || !make_dir_of(sock_path)) return -1;
    strcpy(a.sun_path, sock_path);
    int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC | SOCK_NONBLOCK, 0);
    unlink(sock_path);
    mode_t old = umask(0117);                                       /* 0660 from the start */
    int ok = fd >= 0 && bind(fd, (struct sockaddr *)&a, sizeof a) == 0;
    umask(old);
    struct group *g = getgrnam(APP_GROUP);
    if (ok && g && lchown(sock_path, (uid_t)-1, g->gr_gid) != 0) say("socket: group %s: %s", APP_GROUP, strerror(errno));
    if (!ok || listen(fd, MAX_CLIENTS) != 0) {
        if (fd >= 0) close(fd);
        return -1;
    }
    return fd;
}

static void drop(struct client *c) {
    close(c->fd);
    c->fd = -1;
}

static void tell(struct client *c) {
    char s[128];
    int n = snprintf(s, sizeof s, "{\"ev\":\"status\",\"state\":\"%s\",\"video\":%d,\"others\":%d}\n", STATE[state], want[VIDEO], want[OTHERS]);
    if (c->fd >= 0 && send(c->fd, s, (size_t)n, MSG_NOSIGNAL | MSG_DONTWAIT) != n) drop(c);
}

static void tell_all(void) {
    for (int i = 0; i < MAX_CLIENTS; i++) tell(&clients[i]);
}

static int value_of(const char *line, const char *key) {
    char k[24];
    snprintf(k, sizeof k, "\"%s\":", key);
    const char *p = strstr(line, k);
    if (!p) return -1;
    p += strlen(k);
    return (*p == '0' || *p == '1') && (p[1] == ',' || p[1] == '}') ? *p - '0' : -1;
}

/* {"cmd":"set","video":0|1,"others":0|1}, either or both. A choice that
 * cannot be saved is not taken; the answer says what is in effect. */
static void command(struct client *c, const char *line) {
    int next[LOCKS], changed = 0;
    for (int l = 0; l < LOCKS; l++) {
        int v = strstr(line, "\"cmd\":\"set\"") ? value_of(line, KEY[l]) : -1;
        next[l] = v < 0 ? want[l] : v;
        changed |= next[l] != want[l];
    }
    if (!changed) { tell(c); return; }
    if (!save_settings(next)) {
        say("settings not saved: %s", strerror(errno));
        tell(c);
        return;
    }
    for (int l = 0; l < LOCKS; l++) {
        if (next[l] == want[l]) continue;
        want[l] = next[l];
        say("%s: %s", KEY[l], want[l] ? "unlocked in motion" : "BMW's lock");
        if (state == ACTIVE && !write_flag(l, want[l])) {
            say("the HMI's speed-lock service is not where it was");
            state = UNSUPPORTED;
        }
    }
    tell_all();
}

static void receive(struct client *c) {
    ssize_t n = recv(c->fd, c->line + c->len, sizeof c->line - 1 - c->len, MSG_DONTWAIT);
    if (n <= 0) {
        if (n == 0 || (errno != EAGAIN && errno != EINTR)) drop(c);
        return;
    }
    c->len += (size_t)n;
    c->line[c->len] = 0;
    char *nl;
    while (c->fd >= 0 && (nl = strchr(c->line, '\n'))) {
        *nl = 0;
        command(c, c->line);
        c->len -= (size_t)(nl + 1 - c->line);
        memmove(c->line, nl + 1, c->len + 1);
    }
    if (c->len >= sizeof c->line - 1) drop(c);
}

/* One try to find the service. 1: found, 0: try again, -1: never. */
static int attach(void) {
    static int have_class;
    static pid_t pid = -1;
    if (pid < 0) {
        char p[64];
        if ((pid = find_process()) < 0) return 0;
        snprintf(p, sizeof p, "/proc/%d/mem", pid);
        mem = open(p, O_RDWR | O_CLOEXEC);
        if (mem < 0) { say("%s: %s", p, strerror(errno)); return -1; }
    }
    if (!read_maps(pid)) return -1;
    if (!have_class && !(have_class = find_class(pid))) { say("%s has no speed-lock service this tool knows", process); return -1; }
    return find_object();
}

static void on_stop(int sig) {
    (void)sig;
    stopping = 1;
}

int main(int argc, char **argv) {
    int opt, tries = 0;
    while ((opt = getopt(argc, argv, "p:s:d:")) != -1) {
        if (opt == 'p') process = optarg;
        else if (opt == 's') sock_path = optarg;
        else if (opt == 'd') state_dir = optarg;
        else return 2;
    }
    /* stop signals arrive only inside ppoll */
    sigset_t block, wait;
    struct sigaction sa = { .sa_handler = on_stop };
    sigemptyset(&block);
    sigaddset(&block, SIGTERM);
    sigaddset(&block, SIGINT);
    sigprocmask(SIG_BLOCK, &block, &wait);
    sigdelset(&wait, SIGTERM);
    sigdelset(&wait, SIGINT);
    sigaction(SIGTERM, &sa, NULL);
    sigaction(SIGINT, &sa, NULL);

    for (int i = 0; i < MAX_CLIENTS; i++) clients[i].fd = -1;
    maps = calloc(MAX_MAPS, sizeof *maps);
    load_settings();
    int srv = listen_socket();
    if (!maps || srv < 0) { say("%s: %s", sock_path, strerror(errno)); return 1; }

    while (!stopping) {
        if (state == STARTING) {
            int r = attach();
            if (r > 0) {
                state = ACTIVE;
                for (int l = 0; l < LOCKS; l++)
                    if (want[l] && !write_flag(l, 1)) state = UNSUPPORTED;
            } else if (r < 0 || ++tries >= RETRIES) {
                state = UNSUPPORTED;
            }
            if (state != STARTING) {
                say("%s: video %d, others %d", STATE[state], want[VIDEO], want[OTHERS]);
                free(maps);
                maps = NULL;
                tell_all();
            }
        }
        struct pollfd p[1 + MAX_CLIENTS] = { { .fd = srv, .events = POLLIN } };
        for (int i = 0; i < MAX_CLIENTS; i++) p[1 + i] = (struct pollfd){ .fd = clients[i].fd, .events = POLLIN };
        struct timespec ts = { RETRY_MS / 1000, (RETRY_MS % 1000) * 1000000L };
        if (ppoll(p, 1 + MAX_CLIENTS, state == STARTING ? &ts : NULL, &wait) <= 0) continue;
        for (int i = 0; i < MAX_CLIENTS; i++)
            if (clients[i].fd >= 0 && p[1 + i].revents) receive(&clients[i]);
        if (p[0].revents) {
            int fd = accept4(srv, NULL, NULL, SOCK_CLOEXEC | SOCK_NONBLOCK), i = 0;
            while (i < MAX_CLIENTS && clients[i].fd >= 0) i++;
            if (fd >= 0 && i == MAX_CLIENTS) close(fd);
            else if (fd >= 0) { clients[i].fd = fd; clients[i].len = 0; tell(&clients[i]); }
        }
    }
    /* stopped or removed: BMW's locks again */
    if (state == ACTIVE)
        for (int l = 0; l < LOCKS; l++)
            if (want[l]) write_flag(l, 0);
    unlink(sock_path);
    return 0;
}
