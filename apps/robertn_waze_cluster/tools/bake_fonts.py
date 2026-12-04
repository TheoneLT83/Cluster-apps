#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""The app's supplemental glyph atlases (fonts/woc-<script>[-bold].json, the kit's format, kit/runtime/fonts.js):
the characters of every word of the languages the drawn screens show (locales/*.json), in their capitals too,
with the ASCII range, so a line in that script draws whole from one atlas.

  latin       cs da de es es-US fi fr fr-CA hu id it nb nl pl pt pt-BR ro sk sl sv tr   Ubuntu, narrowed to 85 %
  greek       el                                                                     as the kit's Ubuntu (wdth 85)
  cyrillic    ru uk
  vietnamese  vi       Noto Sans at width 87.5 (Ubuntu has no Vietnamese)
  cjk-sc    zh-CN    Noto Sans SC         japanese  ja    Noto Sans JP
  cjk-tc    zh-TW    Noto Sans TC         korean    ko    Noto Sans KR

The info bar's own two (fonts/woc-panel.json, woc-panel-caps.json): Inter Light for its values, Inter SemiBold for
its labels, ASCII only (Inter-Light.otf, Inter-SemiBold.otf from the Inter family, rsms/inter, in FONTDIR; the script
'panel').

The fullscreen map's three (fonts/woc-bmw*.json), near the cluster's own lettering: Barlow Bold for its speed and
numbers (ASCII), SemiBold for its titles and units, Medium for its other words (these two with Europe's Latin letters
too) (Barlow-Bold.ttf, Barlow-SemiBold.ttf, Barlow-Medium.ttf from Google Fonts, SIL OFL 1.1, in FONTDIR; the script
'bmw').

ar, he and th are drawn in English (they need shaping or right-to-left the kit does not have); their words show on
the tile and the HMI's own screens. Needs Pillow and the fonts (Ubuntu-Regular.ttf, Ubuntu-Bold.ttf from the
Ubuntu font family, NotoSans[wdth,wght].ttf and NotoSans{SC,TC,JP,KR}[wght].ttf from Google Fonts) in FONTDIR:

  python3 tools/bake_fonts.py <fontdir> [script ...]   (only those scripts' atlases, e.g. latin)
"""
import base64, json, os, sys, zlib
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(HERE, 'fonts')
ASCII = ''.join(chr(c) for c in range(32, 127)) + '°·–—…×→←’'
# Latin's too: every letter of Europe's Latin alphabets (Latin-1 and Latin Extended-A, Romanian's comma letters), for
# what the car names in any language: streets on the Road page (Lithuanian's ė, Latvian's ķ ...)
EUROPE = ''.join(chr(c) for c in range(0xa0, 0x180)) + 'ȘșȚț'
SIZES = [24, 32]
SCRIPTS = {
    'latin': (['cs', 'da', 'de', 'es', 'es-US', 'fi', 'fr', 'fr-CA', 'hu', 'id', 'it', 'nb', 'nl', 'pl', 'pt', 'pt-BR', 'ro', 'sk', 'sl',
               'sv', 'tr'], ('Ubuntu-Regular.ttf', None), ('Ubuntu-Bold.ttf', None), 0.85),
    'vietnamese': (['vi'], ('NotoSans[wdth,wght].ttf', (400, 87.5)), ('NotoSans[wdth,wght].ttf', (700, 87.5)), 1),
    'greek': (['el'], ('Ubuntu-Regular.ttf', None), ('Ubuntu-Bold.ttf', None), 0.85),
    'cyrillic': (['ru', 'uk'], ('Ubuntu-Regular.ttf', None), ('Ubuntu-Bold.ttf', None), 0.85),
    'cjk-sc': (['zh-CN'], ('NotoSansSC[wght].ttf', 400), ('NotoSansSC[wght].ttf', 700), 1),
    'cjk-tc': (['zh-TW'], ('NotoSansTC[wght].ttf', 400), ('NotoSansTC[wght].ttf', 700), 1),
    'japanese': (['ja'], ('NotoSansJP[wght].ttf', 400), ('NotoSansJP[wght].ttf', 700), 1),
    'korean': (['ko'], ('NotoSansKR[wght].ttf', 400), ('NotoSansKR[wght].ttf', 700), 1),
}
# the info bar's: family -> (font, sizes)
PANEL = {'woc-panel': ('Inter-Light.otf', [36, 48]), 'woc-panel-caps': ('Inter-SemiBold.otf', [14])}
# the fullscreen map's: family -> (font, sizes)
BMW = {'woc-bmw-num': ('Barlow-Bold.ttf', [32, 48, 96]), 'woc-bmw': ('Barlow-SemiBold.ttf', [24, 32, 48]),
       'woc-bmw-text': ('Barlow-Medium.ttf', [24, 32])}
# families that take Europe's Latin letters too
WIDE = {'woc-bmw', 'woc-bmw-text'}
OWN = {'panel': PANEL, 'bmw': BMW}


def load(fontdir, spec, size):
    f = ImageFont.truetype(os.path.join(fontdir, spec[0]), size)
    if spec[1]:
        f.set_variation_by_axes(list(spec[1]) if isinstance(spec[1], tuple) else [spec[1]])
    return f


def bake(font, size, charset, narrow):
    """One size: glyphs drawn at the size, narrowed horizontally by `narrow`, shelf-packed into a 1024-wide atlas."""
    ascent, descent = font.getmetrics()
    imgs = []
    for ch in charset:
        bbox = font.getbbox(ch, anchor='ls')
        adv = font.getlength(ch) * narrow
        w, h = max(0, bbox[2] - bbox[0]), max(0, bbox[3] - bbox[1])
        im = None
        if w and h:
            im = Image.new('L', (w, h), 0)
            ImageDraw.Draw(im).text((-bbox[0], -bbox[1]), ch, font=font, fill=255, anchor='ls')
            if narrow != 1:
                im = im.resize((max(1, round(w * narrow)), h), Image.LANCZOS)
        imgs.append((ch, im, (round(bbox[0] * narrow), bbox[1]), adv))
    W, x, y, rowh, place = 1024, 0, 0, 0, {}
    for ch, im, _, _ in imgs:
        if im is None:
            place[ch] = (0, 0, 0, 0)
            continue
        if x + im.width > W:
            x, y, rowh = 0, y + rowh + 1, 0
        place[ch] = (x, y, im.width, im.height)
        x += im.width + 1
        rowh = max(rowh, im.height)
    H = y + rowh + 1
    atlas = Image.new('L', (W, H), 0)
    glyphs = {}
    for ch, im, (ox, oy), adv in imgs:
        px, py, pw, ph = place[ch]
        if im is not None:
            atlas.paste(im, (px, py))
        glyphs[ord(ch)] = [px, py, pw, ph, ox, oy, round(adv, 2)]
    return {'size': size, 'ascent': ascent, 'descent': descent, 'atlasW': W, 'atlasH': H,
            'alpha': base64.b64encode(zlib.compress(atlas.tobytes(), 9)).decode(), 'glyphs': glyphs}


def main():
    fontdir = sys.argv[1] if len(sys.argv) > 1 else '.'
    only = sys.argv[2:]
    os.makedirs(OUT, exist_ok=True)
    for group, fams in OWN.items():
        if only and group not in only:
            continue
        for fam, (src, sizes) in fams.items():
            chars = ASCII + (EUROPE if fam in WIDE else '')
            data = {'family': fam, 'source': src, 'cacheKey': fam + ':' + str(len(chars)),
                    'sizes': [bake(load(fontdir, (src, None), s), s, chars, 1) for s in sizes]}
            p = os.path.join(OUT, fam + '.json')
            json.dump(data, open(p, 'w', encoding='utf-8', newline='\n'), separators=(',', ':'), sort_keys=True)
            print(f'{fam}: {len(chars)} characters -> {os.path.getsize(p) // 1024} KiB')
    for script, (codes, regular, bold, narrow) in SCRIPTS.items():
        if only and script not in only:
            continue
        text = ASCII + (EUROPE if script == 'latin' else '')
        for c in codes:
            words = json.load(open(os.path.join(HERE, 'locales', c + '.json'), encoding='utf-8'))['words'].values()
            text += ''.join(words) + ''.join(w.upper() for w in words)
        charset = ''.join(sorted(set(ch for ch in text if ord(ch) >= 32)))
        for weight, spec in (('', regular), ('-bold', bold)):
            fam = 'woc-' + script + weight
            data = {'family': fam, 'source': spec[0], 'cacheKey': fam + ':' + str(len(charset)),
                    'sizes': [bake(load(fontdir, spec, s), s, charset, narrow) for s in SIZES]}
            p = os.path.join(OUT, fam + '.json')
            json.dump(data, open(p, 'w', encoding='utf-8', newline='\n'), separators=(',', ':'), sort_keys=True)
            print(f'{fam}: {len(charset)} characters -> {os.path.getsize(p) // 1024} KiB')


if __name__ == '__main__':
    main()
