# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Robert Nisipeanu
"""Draws the preview pictures, in the style of Maps on cluster's
(robertn_waze_cluster/tools/make_previews.py): python3 tools/make_previews.py"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[1] / 'package/rhmiData/variantGroups/Common/images'
# The HMI lays the description over the bottom 220 pixels of a 957 x 639 pane.
W, H, S = 957, 639, 3
WHITE, RED, DIM, PANEL = '#eff3f6', '#ff533a', '#a7afb9', '#14151a'


def pane():
    global draw
    image = Image.new('RGBA', (W * S, H * S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    return image


def box(x, y, w, h):
    return tuple(round(i * S) for i in (x, y, x + w, y + h))


def rect(x, y, w, h, r=12, colour=WHITE, fill=PANEL, width=5):
    draw.rounded_rectangle(box(x, y, w, h), r * S, fill, colour, width * S)


def line(*xy, colour=WHITE, width=6):
    draw.line([round(i * S) for i in xy], colour, width * S, joint='curve')


def motion(y):
    """Speed lines on both sides of the screen."""
    for side, x in ((-1, 150), (1, 807)):
        for k, length in ((-1, 54), (0, 90), (1, 54)):
            line(x - side * 40, y + k * 46, x - side * 40 + side * length, y + k * 46, colour=DIM, width=6)


def save(image, name):
    image.resize((W, H), Image.LANCZOS).quantize(64, dither=Image.Dither.NONE).save(OUT / name, optimize=True)


image = pane()
motion(215)
rect(248, 95, 461, 240, 22, width=7)
draw.polygon([(i * S, j * S) for i, j in ((445, 165), (445, 265), (530, 215))], RED)
line(288, 305, 669, 305, colour=DIM)
line(288, 305, 420, 305, colour=RED)
save(image, 'preview-video.png')

image = pane()
motion(215)
rect(248, 95, 461, 240, 22, width=7)
rect(278, 120, 401, 50, 10, DIM, width=4)
line(298, 145, 410, 145)
line(424, 131, 424, 159, colour=RED, width=5)
for row, (x, n) in enumerate(((278, 10), (298, 9), (338, 7))):
    for k in range(n):
        rect(x + k * 40.6, 188 + row * 44, 34, 34, 7, DIM, width=3)
save(image, 'preview-others.png')

image = pane()
rect(248, 95, 461, 240, 22, width=7)
draw.arc(box(423, 160, 110, 110), -30, 270, RED, 12 * S)
draw.polygon([(i * S, j * S) for i, j in ((476, 142), (476, 190), (512, 166))], RED)
save(image, 'preview-restart.png')
