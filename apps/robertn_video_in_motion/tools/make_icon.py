# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Robert Nisipeanu
import sys
from PIL import Image, ImageDraw

# 140x140 tile icon, supersampled 4x: a screen with a play triangle, on a stand.
out = sys.argv[1]
S = 4
img = Image.new("RGBA", (140 * S, 140 * S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
col = (235, 238, 242, 255)
d.rounded_rectangle([20 * S, 32 * S, 120 * S, 96 * S], radius=8 * S, outline=col, width=6 * S)
d.polygon([(60 * S, 49 * S), (60 * S, 79 * S), (86 * S, 64 * S)], fill=col)
d.rounded_rectangle([46 * S, 105 * S, 94 * S, 111 * S], radius=3 * S, fill=col)
img.resize((140, 140), Image.LANCZOS).save(out)
