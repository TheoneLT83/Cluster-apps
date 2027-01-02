# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Robert Nisipeanu

# video-in-motion (README.md).
#
#   make test      the daemon against a stand-in HMI (Linux x86-64)
#   make target    the head-unit binary in build/target, built in the cluster
#                  renderer's toolchain image (../cluster-render/docker)

CC    ?= cc
CXX   ?= c++
NODE  ?= node
BUILD ?= build
CFLAGS = -std=gnu11 -O2 -Wall -Wextra -Werror

.PHONY: test target clean

test: $(BUILD)/host/video-in-motion $(BUILD)/host/fake_hmi
	$(NODE) test/test.js $(BUILD)/host

$(BUILD)/host/video-in-motion: src/video-in-motion.c
	@mkdir -p $(@D)
	$(CC) $(CFLAGS) -o $@ $<

$(BUILD)/host/fake_hmi: test/fake_hmi.cpp
	@mkdir -p $(@D)
	$(CXX) -std=c++14 -O1 -fcf-protection=none -Wall -Wextra -Werror -o $@ $<

# The unit's loader is in /lib; it has no /lib64.
target:
	docker run --rm --init --platform linux/amd64 --user "$$(id -u):$$(id -g)" -v "$(CURDIR):/w" -w /w \
		"$$(make -s -C ../cluster-render image)" \
		sh -c 'mkdir -p $(BUILD)/target && gcc $(CFLAGS) -s -Wl,--dynamic-linker=/lib/ld-linux-x86-64.so.2 -o $(BUILD)/target/video-in-motion src/video-in-motion.c'

clean:
	rm -rf $(BUILD)
