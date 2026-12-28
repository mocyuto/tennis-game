"""顔に載せる目、眉、鼻、口の絵。表情ごとに1コマ

座標は、見本の絵をなぞった画素の位置。Panelのcenterが両目の真ん中、scaleが見本ごとの大きさの違い
"""

from PIL import Image, ImageChops, ImageDraw

from .maths import curve, lerp, smooth

# コマの並び。src/render/face.tsと同じ順
FACES = ("normal", "blink", "happy", "effort", "sad")
COLUMNS, ROWS = 3, 2
CELL = 640
# 1コマに収める範囲。両目の真ん中からの左右、上、下
HALF, TOP, BOTTOM = 200, -175, 225
FINE = 3

# どの肌の色にも重ねられる影
SHADOW = (120, 48, 28, 128)
WHITE = (250, 249, 252, 255)


class Panel:
    """1コマ分の絵と眉"""

    def __init__(self, drop=0.0):
        size = CELL * FINE
        self.ink = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        self.brow = Image.new("L", (size, size), 0)
        self.center, self.scale, self.flip = (0, 0), 1.0, False
        # 顔の形の変化で、顎が下がる量
        self.drop = drop

    def use(self, x, y, scale=1.0):
        self.center, self.scale = (x, y), scale
        return self

    def place(self, point):
        x, y = ((c - o) / self.scale for c, o in zip(point, self.center))
        if self.flip:
            x = -x
        if self.drop:
            # 顎と一緒に下がる分を、先に戻した高さ
            low, high = TOP, BOTTOM
            for _ in range(24):
                middle = (low + high) / 2
                low, high = (middle, high) if middle + jaw_drop(middle, self.drop) < y else (low, middle)
            y = low
        unit = CELL * FINE / (HALF * 2)
        return (x + HALF) * unit, (y - TOP) * unit

    def outline(self, *lines):
        return [self.place(p) for line in lines for p in curve(line)]

    def lay(self, layer, mask=None):
        if mask:
            layer.putalpha(ImageChops.multiply(layer.getchannel("A"), mask))
        self.ink = Image.alpha_composite(self.ink, layer)

    def blank(self):
        return Image.new("RGBA", self.ink.size, (0, 0, 0, 0))

    def mask(self, *lines):
        image = Image.new("L", self.ink.size, 0)
        ImageDraw.Draw(image).polygon(self.outline(*lines), fill=255)
        return image

    # なめらかな線をつないで囲んだ面
    def fill(self, color, *lines, mask=None):
        layer = self.blank()
        ImageDraw.Draw(layer).polygon(self.outline(*lines), fill=color)
        self.lay(layer, mask)

    # 太さの変わる線。widthsは始点から終点までの太さ
    def stroke(self, color, line, widths, mask=None):
        layer = self.blank()
        self.trace(ImageDraw.Draw(layer), color, line, widths)
        self.lay(layer, mask)

    def trace(self, draw, color, line, widths):
        unit = CELL * FINE / (HALF * 2) / self.scale
        points = self.outline(line)
        for i, (p, q) in enumerate(zip(points, points[1:])):
            for t in (0, 0.25, 0.5, 0.75, 1):
                at = (i + t) / (len(points) - 1) * (len(widths) - 1)
                k = min(int(at), len(widths) - 2)
                r = lerp(widths[k], widths[k + 1], at - k) * unit / 2
                x, y = lerp(p[0], q[0], t), lerp(p[1], q[1], t)
                draw.ellipse([x - r, y - r, x + r, y + r], fill=color)

    def ellipse(self, color, x, y, rx, ry, mask=None):
        layer = self.blank()
        (left, top), (right, bottom) = self.place((x - rx, y - ry)), self.place((x + rx, y + ry))
        ImageDraw.Draw(layer).ellipse([min(left, right), top, max(left, right), bottom], fill=color)
        self.lay(layer, mask)

    # 縁へ向かって薄くなる楕円
    def glow(self, color, x, y, rx, ry):
        (left, top), (right, bottom) = self.place((x - rx, y - ry)), self.place((x + rx, y + ry))
        left, right = sorted((left, right))
        fade = Image.radial_gradient("L").point(lambda v: round(color[3] * (1 - smooth(v / 181, 0.1, 0.98))))
        fade = fade.resize((round(right - left), round(bottom - top)))
        alpha = Image.new("L", self.ink.size, 0)
        alpha.paste(fade, (round(left), round(top)))
        self.lay(Image.new("RGBA", self.ink.size, color[:3] + (255,)), alpha)

    # 縦の色の変化を付けた楕円
    def shade(self, colors, x, y, rx, ry, mask):
        (_, top), (_, bottom) = self.place((x, y - ry)), self.place((x, y + ry))
        strip = Image.new("RGBA", (1, self.ink.height))
        for row in range(strip.height):
            at = min(1, max(0, (row - top) / (bottom - top))) * (len(colors) - 1)
            i = min(int(at), len(colors) - 2)
            color = tuple(round(lerp(a, b, at - i)) for a, b in zip(colors[i], colors[i + 1]))
            strip.putpixel((0, row), color + (255,))
        layer = strip.resize(self.ink.size)
        disc = Image.new("L", self.ink.size, 0)
        (left, _), (right, _) = self.place((x - rx, y)), self.place((x + rx, y))
        ImageDraw.Draw(disc).ellipse([min(left, right), top, max(left, right), bottom], fill=255)
        self.lay(layer, ImageChops.multiply(disc, mask))

    def eyebrow(self, *lines):
        ImageDraw.Draw(self.brow).polygon(self.outline(*lines), fill=255)

    # 左の絵を描く関数を、左右に使う。sideは左が-1、右が1
    def both(self, draw):
        for side in (-1, 1):
            self.flip = side > 0
            draw(side)
        self.flip = False


# 口を開けたときに、目からyだけ下の点が下がる量
def jaw_drop(y, drop):
    return drop * smooth(y, 95, 236)


def boy_eye(panel, side, top, bottom, lid, tail, iris, light, lower, crease):
    line = (14, 13, 24, 255)
    mask = panel.mask(top, bottom)
    panel.fill(WHITE, top, bottom)
    x, y, rx, ry = iris
    panel.fill((176, 180, 206, 255), top, [(px, py + 7) for px, py in reversed(top)], mask=mask)
    panel.ellipse(line, x, y, rx + 1, ry + 1, mask)
    panel.shade([(24, 28, 78), (34, 44, 112), (66, 98, 186), (112, 150, 232)], x, y, rx - 2, ry - 2.2, mask)
    for k in (-1, 1):
        panel.ellipse((142, 176, 246, 255), x + k * rx * 0.48, y + ry * 0.44, rx * 0.2, ry * 0.17, mask)
    panel.ellipse((12, 14, 34, 255), x + 1, y + 1.5, rx * 0.32, ry * 0.32, mask)
    # 光はどちらの目も同じ側
    lx, ly, lr = light
    panel.ellipse((255, 255, 255, 255), x + (lx - x) * -side, ly, lr, lr * 1.05, mask)
    panel.fill(line, *lid)
    panel.fill(line, *tail)
    panel.stroke(line, lower, [0.4, 1.8, 1.8, 0.4])
    panel.stroke((92, 48, 40, 255), crease, [0.3, 1.4, 1.2, 0.3])


def boy_nose(panel, shadow, line, nostrils):
    panel.fill(SHADOW, *shadow)
    panel.stroke((38, 20, 26, 255), line, [0.4, 1.7, 1.9, 1.5])
    for nostril in nostrils:
        panel.stroke((60, 30, 30, 255), nostril, [0.6, 1.6, 0.6])


def boy_open_eyes(panel):
    panel.use(318, 404)

    def eye(side):
        panel.fill(SHADOW, [(240, 380), (258, 376), (280, 380), (295, 387)], [(304, 409), (290, 400), (270, 386)])
        boy_eye(
            panel,
            side,
            [(200, 402), (212, 395), (222, 391.5), (236, 390.5), (250, 391.5), (259, 394.5), (269, 401), (277, 411)],
            [(273, 418), (266, 423), (250, 424.5), (230, 424.5), (218, 422), (208, 415)],
            (
                [(181, 398.5), (194, 394), (205, 388), (216, 385), (228, 383), (240, 383), (253, 385)]
                + [(263, 389), (271, 395), (277, 403), (282, 414)],
                [(273, 405), (265, 399), (257, 395), (249, 392.5), (236, 391.5), (223, 392.5), (212, 396), (201, 402.5)],
            ),
            ([(181, 398.5), (190, 395), (201, 399)], [(203, 407), (209, 417)], [(198, 408), (190, 402)]),
            (243, 404.5, 18, 20.5),
            (237.5, 397, 5.4),
            [(218, 421.5), (226, 424.5), (244, 425), (268, 423.5)],
            [(222, 379), (238, 377), (256, 382), (276, 396)],
        )

    panel.both(eye)


def boy_brows(panel, lift=0):
    panel.use(318, 404 + lift)
    panel.both(
        lambda _: panel.eyebrow(
            [(188, 359), (205, 353.5), (222, 353), (240, 356), (258, 361.5), (275, 367), (288, 372), (300, 389)],
            [(290, 384.5), (275, 378.5), (260, 373.5), (240, 367.5), (222, 362.5), (208, 360.5)],
        )
    )


def boy_calm_nose(panel):
    panel.use(318, 404)
    boy_nose(
        panel,
        ([(317.5, 428), (310, 447), (303, 473), (301.5, 485), (304, 496), (310, 504), (317.5, 511)],),
        [(317.8, 428), (318, 455), (318.2, 485), (318, 511)],
        ([(305, 501), (309, 500), (313.5, 505)], [(326.5, 504.5), (330, 501), (334.5, 503.5)]),
    )


def boy_calm_mouth(panel):
    panel.use(318, 404)
    panel.stroke((38, 20, 26, 255), [(272, 551), (290, 549), (318, 548.4), (346, 549), (365, 550.5)], [1.4, 2.1, 2.1, 1.6])
    panel.fill(SHADOW, [(297, 570), (318, 567.5), (340, 570)], [(332, 575), (318, 577), (305, 575)])
    panel.stroke((84, 44, 36, 255), [(299, 569.5), (318, 568), (338, 569.5)], [0.4, 1.4, 0.4])


def boy_grin(panel):
    line = (34, 18, 26, 255)
    mouth = (
        [(287, 1050), (287, 1042), (290, 1037.5), (298, 1033.5), (312, 1033.5), (330, 1034), (345, 1031.5)]
        + [(360, 1029), (372, 1029), (380, 1034), (385, 1043), (382, 1050)],
        [(372, 1052), (355, 1050.5), (335, 1050), (318, 1051.5), (303, 1054.5), (293, 1055), (287, 1050)],
    )
    panel.fill(line, *mouth)
    panel.fill((206, 206, 220, 255), [(291, 1048), (295, 1037), (318, 1036), (350, 1033), (375, 1033), (381, 1045)], [(372, 1050), (335, 1048), (297, 1053)])  # fmt: skip
    panel.fill((250, 250, 253, 255), [(301, 1052), (304, 1036.5), (318, 1036), (350, 1033), (366, 1032)], [(368, 1049.5), (350, 1048.5), (335, 1048), (315, 1050)])  # fmt: skip
    panel.stroke((60, 44, 56, 255), [(292, 1044), (302, 1045.5), (312, 1043.8)], [1.4, 1.2, 0.3])
    panel.stroke((60, 44, 56, 255), [(361, 1041), (370, 1042), (380, 1040)], [0.3, 1.2, 1.4])
    panel.stroke(line, [*mouth[0], *mouth[1]], [2.6, 2.2, 2.6, 2.2, 2.6])
    panel.fill(SHADOW, [(313, 1075), (325, 1069), (340, 1067), (352, 1070), (360, 1077)], [(345, 1073.5), (332, 1073.5), (319, 1079)])  # fmt: skip


def boy_normal(panel):
    boy_calm_nose(panel)
    boy_calm_mouth(panel)
    boy_open_eyes(panel)
    boy_brows(panel)


def boy_blink(panel):
    boy_calm_nose(panel)
    boy_calm_mouth(panel)
    panel.use(318, 404)
    panel.both(
        lambda _: panel.fill(
            (14, 13, 24, 255),
            [(186, 405), (203, 412), (222, 416), (243, 417), (262, 413.5), (280, 405)],
            [(264, 417.5), (244, 422), (222, 421.5), (202, 416)],
        )
    )
    boy_brows(panel, -3)


def boy_happy(panel):
    panel.use(325, 222, 0.905)
    boy_nose(
        panel,
        ([(325, 233), (317, 248), (311, 265), (313, 274), (319, 281), (325.5, 285)],),
        [(325.3, 232), (326, 250), (326, 268), (325.5, 285)],
        ([(313, 280.5), (317, 278), (321.5, 281)], [(336.5, 280), (340, 278), (344, 281.5)]),
    )
    for x, y, length in ((216, 277, 14), (225, 279, 21), (237, 277, 19), (249, 273, 12)):
        panel.stroke((150, 82, 60, 220), [(x, y), (x + length * 0.8, y - length)], [0.8, 1.1])
        panel.stroke((150, 82, 60, 220), [(x + 176, y - 7), (x + 176 + length * 0.8, y - 7 - length)], [0.8, 1.1])

    line = (34, 16, 24, 255)
    mouth = (
        [(263, 321), (270, 316.5), (285, 311), (305, 306.5), (327, 305), (350, 306.5), (370, 311), (383, 315.5), (390, 321)],
        [(388, 332), (380, 353), (370, 374), (358, 388), (343, 397), (328, 400), (312, 397.5), (296, 387)]
        + [(283, 370), (274, 353), (266, 333), (263, 321)],
    )
    inside = panel.mask(*mouth)
    panel.fill((58, 26, 32, 255), *mouth)
    panel.fill((150, 72, 80, 255), [(268, 380), (283, 352), (305, 336), (328, 333), (350, 336), (370, 350), (386, 380)], [(328, 410)], mask=inside)  # fmt: skip
    panel.fill((236, 128, 130, 255), [(268, 390), (283, 363), (305, 348), (328, 345), (352, 348), (370, 362), (386, 390)], [(328, 412)], mask=inside)  # fmt: skip
    panel.fill((176, 176, 200, 255), [(262, 312), (327, 300), (392, 312)], [(385, 331), (378, 332), (371, 325), (350, 322), (328, 321), (305, 322.5), (284, 326), (276, 333), (269, 330)], mask=inside)  # fmt: skip
    panel.fill((250, 250, 253, 255), [(276, 312), (327, 300), (378, 312)], [(377, 326), (350, 321), (328, 320), (305, 321.5), (276, 327)], mask=inside)  # fmt: skip
    panel.stroke(line, [*mouth[0], *mouth[1]], [2.4, 2.2, 2.6, 2.2, 2.4])
    panel.fill(SHADOW, [(312, 416), (328, 417.5), (347, 415.5)], [(338, 423), (329, 426), (318, 423)])

    def eye(side):
        panel.fill(SHADOW, [(262, 188), (276, 181), (298, 188), (309, 200)], [(317, 219), (305, 208), (290, 197), (276, 190)])
        boy_eye(
            panel,
            side,
            [(214, 227), (220, 218), (228, 211), (238, 206), (252, 203.5), (266, 205), (277, 210.5), (287, 220)],
            [(287, 229), (283, 237), (265, 234.5), (250, 234.5), (235, 237), (221, 240)],
            (
                [(196, 228), (208, 222), (215, 213), (225, 205), (240, 199.5), (256, 198), (270, 200.5)]
                + [(281, 206.5), (289, 215), (295, 228)],
                [(285, 217), (276, 210.5), (266, 206), (252, 204.5), (238, 207), (228, 212), (220, 219), (214, 228)],
            ),
            ([(196, 228), (206, 224), (214, 225)], [(216, 231), (222, 239)], [(212, 231), (205, 228.5)]),
            (258, 219, 16.5, 18.5),
            (257, 211, 5.6),
            [(218, 241), (234, 237.5), (255, 235), (284, 237.5)],
            [(256, 190.5), (270, 189), (283, 193), (296, 204)],
        )

    panel.both(eye)
    panel.both(
        lambda _: panel.eyebrow(
            [(203, 190), (212, 177), (225, 170), (240, 167), (255, 167), (272, 169.5), (286, 175), (297, 182), (310, 202)],
            [(299, 192), (287, 185.5), (272, 178), (255, 173.5), (240, 173), (226, 176.5), (214, 183)],
        )
    )


def boy_effort(panel):
    boy_calm_nose(panel)
    boy_open_eyes(panel)
    # 悔しい顔より小さく食いしばった口
    panel.use(336, 892, 1.13)
    boy_grin(panel)
    panel.use(318, 404)
    panel.both(
        lambda _: panel.eyebrow(
            [(186, 353), (203, 351), (222, 354), (240, 360), (258, 367), (276, 373), (292, 378), (302, 384), (299, 392)],
            [(285, 389), (270, 385), (252, 378), (236, 371), (220, 364.5), (204, 360)],
        )
    )
    crease = (110, 56, 40, 255)
    panel.stroke(crease, [(309, 362), (313, 376), (309, 390)], [0.4, 1.6, 0.6])
    panel.stroke(crease, [(328, 362), (324, 376), (328, 390)], [0.4, 1.6, 0.6])


def boy_sad(panel):
    panel.use(328, 918, 0.905)
    crease = (110, 56, 40, 255)

    def eye(side):
        panel.fill(
            SHADOW,
            [(296, 922), (314, 916), (328, 915), (318, 921), (328, 936)],
            [(314, 930), (300, 939), (278, 941), (264, 941), (286, 935), (298, 929)],
        )
        boy_eye(
            panel,
            side,
            [(219, 911), (240, 912.5), (262, 914.5), (280, 916.5), (290, 920), (297, 926)],
            [(286, 929.5), (262, 930.5), (245, 930), (235, 925), (226, 918)],
            (
                [(203, 906), (214, 905.5), (230, 907), (250, 909.5), (270, 911.5), (286, 914.5), (297, 920), (306, 930)],
                [(291, 922), (280, 918), (262, 915.5), (240, 913.5), (224, 912)],
            ),
            ([(203, 906), (214, 907), (224, 911)], [(231, 919), (241, 929)], [(226, 919), (215, 911)]),
            (264, 916, 16.5, 16),
            (261, 919, 4.6),
            [(238, 927.5), (247, 930.8), (264, 931), (293, 929)],
            [(226, 902), (244, 903), (262, 905.5), (276, 908)],
        )
        # 眉間のしわ
        panel.stroke(crease, [(309, 871), (316, 884), (322, 895), (322, 906), (316, 916)], [0.4, 1.8, 2, 0.6])

    panel.both(eye)
    panel.stroke(crease, [(333, 872), (330, 888), (333, 905)], [0.4, 1.5, 0.4])
    panel.both(
        lambda _: panel.eyebrow(
            [(202, 882), (215, 879.5), (228, 882.5), (240, 888.5), (255, 895.5), (272, 900.5), (290, 904.5), (305, 908.5), (315, 913), (312, 920)],  # fmt: skip
            [(300, 917.5), (285, 913.5), (268, 908.5), (250, 902), (235, 895), (222, 887.5)],
        )
    )
    boy_nose(
        panel,
        ([(328, 942), (320, 960), (312, 980), (309, 995), (313, 1002), (322, 1007.5), (329, 1014)],),
        [(327.6, 941), (328.5, 965), (329, 990), (329.5, 1014)],
        ([(341, 1010.5), (345, 1006.5), (350, 1005.8)],),
    )
    boy_grin(panel)
    # 汗
    drop = [(434.5, 942), (430, 956), (428.5, 965), (433, 971.5), (438, 970), (440, 963), (437, 954), (434.5, 942)]
    panel.ellipse(SHADOW, 434, 970, 5.5, 6)
    panel.fill((255, 255, 255, 120), drop)
    panel.stroke((255, 255, 255, 255), drop, [1, 2, 1.6, 2, 1])


def girl_eye(panel, side, top, bottom, lid, tail, iris, light, lower, crease, lashes):
    line = (52, 26, 32, 255)
    brown = (128, 58, 52, 255)
    mask = panel.mask(top, bottom)
    panel.fill((255, 251, 252, 255), top, bottom)
    panel.fill((206, 196, 216, 255), top, [(px, py + 8) for px, py in reversed(top)], mask=mask)
    x, y, rx, ry = iris
    panel.ellipse((50, 28, 38, 255), x, y, rx + 0.6, ry + 0.6, mask)
    panel.shade(
        [(52, 46, 78), (66, 44, 62), (120, 60, 40), (222, 138, 50), (250, 196, 96), (255, 238, 170)],
        x, y, rx - 1.8, ry - 1.8, mask,
    )  # fmt: skip
    # 瞳の模様
    ring = [(x - rx * 0.55, y + 1), (x - rx * 0.3, y + ry * 0.45), (x, y + ry * 0.58), (x + rx * 0.3, y + ry * 0.45), (x + rx * 0.55, y + 1)]  # fmt: skip
    panel.stroke((150, 80, 36, 200), ring, [0.6, 1.4, 1.4, 0.6], mask)
    for k in (-0.55, -0.28, 0.28, 0.55):
        spoke = [(x + rx * k * 0.75, y + ry * 0.42), (x + rx * k * 1.15, y + ry * 0.76)]
        panel.stroke((206, 126, 48, 170), spoke, [1.4, 0.3], mask)
    panel.ellipse((62, 28, 30, 255), x + 1, y - 0.5, rx * 0.27, ry * 0.34, mask)
    panel.ellipse((112, 58, 44, 255), x + 1, y + 1, rx * 0.15, ry * 0.2, mask)
    panel.ellipse((132, 138, 190, 130), x + rx * 0.58, y - ry * 0.5, rx * 0.17, ry * 0.2, mask)
    panel.ellipse((132, 138, 190, 130), x - rx * 0.62, y - ry * 0.42, rx * 0.14, ry * 0.18, mask)
    lx, ly, lw, lh = light
    spot = x + (lx - x) * -side
    panel.ellipse((255, 255, 255, 255), spot, ly, lw, lh, mask)
    panel.ellipse((255, 255, 255, 255), x + 2 * -side, ly + lh * 1.7, lw * 0.3, lw * 0.32, mask)
    panel.ellipse((255, 252, 240, 255), x - rx * 0.76, y + ry * 0.34, lw * 0.34, lw * 0.3, mask)
    panel.ellipse((255, 252, 240, 255), x + rx * 0.84, y + ry * 0.2, lw * 0.4, lw * 0.2, mask)

    panel.fill(brown, *tail)
    panel.fill(line, *lid)
    panel.stroke(brown, lower, [0.5, 1.5, 1.5, 0.5])
    panel.stroke((206, 118, 96, 255), crease, [0.4, 1.7, 1.7, 0.4])
    for lash in lashes:
        panel.stroke(line, lash, [2.8, 0.3])


def girl_blush(panel, x, y):
    panel.both(lambda _: panel.glow((255, 118, 110, 120), x, y, 46, 27))

    def hatch(_):
        for i in range(8):
            left = x - 22 + i * 6.2
            panel.stroke((226, 112, 100, 150), [(left, y + 9), (left + 9, y - 8)], [0.5, 0.9])
        panel.ellipse((255, 255, 255, 210), x - 24, y - 9, 2, 1.7)

    panel.both(hatch)


def girl_nose(panel, x, y):
    panel.ellipse((255, 255, 255, 190), x - 3, y - 8, 3.4, 7)
    panel.stroke((124, 54, 46, 255), [(x + 0.6, y), (x + 1, y + 9)], [1.6, 2.2])


def girl_open_eyes(panel):
    panel.use(317, 400)
    panel.both(
        lambda side: girl_eye(
            panel,
            side,
            [(199, 401), (205, 393), (213, 386), (224, 380.5), (238, 378), (252, 380.5), (262, 386), (269, 395)],
            [(270, 406), (266, 418), (258, 426), (245, 428), (228, 428.5), (214, 425), (205, 417), (199, 408)],
            (
                [(174, 398), (190, 393), (197, 385), (206, 377), (216, 371), (230, 367), (245, 367.5)]
                + [(257, 371), (266, 378), (273, 387), (280, 401)],
                [(270, 393), (262, 387), (252, 382), (238, 379.5), (224, 382), (213, 387.5), (205, 394.5), (199, 402)],
            ),
            ([(174, 398), (190, 396), (200, 398)], [(201, 408), (208, 418)], [(196, 412), (186, 402)]),
            (240.5, 403.5, 25.5, 25),
            (234.5, 387, 6.8, 5.8),
            [(208, 423), (222, 428), (242, 428.5), (262, 424)],
            [(196, 374), (212, 364), (232, 360), (252, 362.5), (268, 371), (278, 385)],
            (
                [(207, 379), (187, 378)],
                [(200, 385), (180, 388)],
                [(216, 372), (201, 367)],
                [(236, 369), (231, 361)],
                [(216, 425), (211, 430)],
                [(226, 428), (222, 433)],
            ),
        )
    )


def girl_brows(panel, lift=0):
    panel.use(317, 400 + lift)
    panel.both(
        lambda _: panel.eyebrow(
            [(178, 350), (190, 338), (203, 329), (220, 321), (238, 316), (255, 315), (268, 318), (281, 326)],
            [(268, 323.5), (255, 321.5), (238, 322), (222, 326), (205, 333.5), (192, 341.5)],
        )
    )


def girl_calm(panel):
    panel.use(317, 400)
    girl_blush(panel, 236, 450)
    girl_nose(panel, 319, 460)


def girl_calm_mouth(panel):
    panel.use(317, 400)
    line = (118, 52, 46, 255)
    panel.fill((244, 150, 134, 120), [(304, 517), (320, 516), (336, 517)], [(328, 521.5), (320, 522.5), (312, 521.5)])
    panel.stroke(line, [(292, 517), (301, 515.5), (310, 514.6), (319, 515)], [2.8, 1.8, 0.9])
    panel.stroke(line, [(319, 515), (330, 514.4), (339, 515.4), (347, 516.6)], [0.9, 1.8, 2.8])
    panel.stroke((240, 146, 130, 190), [(311, 527), (319.5, 528), (328, 527)], [0.6, 2, 0.6])


def girl_grin(panel):
    line = (104, 40, 42, 255)
    mouth = (
        [(270, 1075), (274, 1068), (282, 1064.8), (300, 1067), (318, 1066.5), (332, 1064.3), (339, 1067), (343, 1074)],
        [(341, 1079.6), (330, 1079.6), (310, 1077.5), (290, 1079), (276, 1080.6), (270, 1075)],
    )
    panel.fill(line, *mouth)
    panel.fill((252, 248, 251, 255), [(275, 1077), (279, 1068), (300, 1069.5), (318, 1069), (334, 1067.5), (338, 1076)], [(330, 1077), (310, 1075.4), (290, 1077)])  # fmt: skip
    panel.stroke((150, 104, 118, 255), [(274, 1073), (284, 1073.6)], [1.4, 0.3])
    panel.stroke((150, 104, 118, 255), [(330, 1072.6), (340, 1072)], [0.3, 1.4])
    panel.stroke(line, [*mouth[0], *mouth[1]], [2.2, 2, 2.2, 2, 2.2])
    panel.stroke((240, 146, 130, 190), [(299, 1087.5), (307, 1088.5), (315, 1087.5)], [0.6, 2, 0.6])


def girl_normal(panel):
    girl_calm(panel)
    girl_calm_mouth(panel)
    girl_open_eyes(panel)
    girl_brows(panel)


def girl_blink(panel):
    girl_calm(panel)
    girl_calm_mouth(panel)
    panel.use(317, 400)
    line = (52, 26, 32, 255)

    def eye(_):
        panel.fill(
            line,
            [(178, 404), (196, 413), (216, 419), (238, 420), (258, 416), (276, 405)],
            [(260, 420.5), (238, 426), (215, 425), (194, 417)],
        )
        for lash in ([(196, 414), (184, 420)], [(208, 420), (199, 428)], [(224, 424), (219, 432)]):
            panel.stroke(line, lash, [2.8, 0.3])

    panel.both(eye)
    girl_brows(panel, -4)


def girl_happy(panel):
    panel.use(302, 273, 0.898)
    girl_blush(panel, 230, 318)
    girl_nose(panel, 303, 312)
    line = (108, 42, 44, 255)
    mouth = (
        [(264, 360), (270, 355.5), (285, 349.5), (300, 345.5), (313, 344.8), (328, 347), (340, 351), (349, 357)],
        [(347, 368), (342, 383), (335, 397), (325, 409), (315, 416), (306, 417.5), (296, 414), (285, 403)]
        + [(276, 388), (269, 373), (264, 360)],
    )
    inside = panel.mask(*mouth)
    panel.fill((128, 48, 52, 255), *mouth)
    panel.fill((206, 92, 96, 255), [(264, 392), (280, 368), (300, 358), (314, 357.5), (332, 362), (352, 390)], [(306, 426)], mask=inside)  # fmt: skip
    panel.fill((255, 150, 150, 255), [(264, 398), (280, 378), (300, 369), (314, 368.5), (332, 373), (352, 398)], [(306, 428)], mask=inside)  # fmt: skip
    panel.fill((255, 252, 253, 255), [(271, 356), (285, 340), (330, 340), (343, 354)], [(339, 356), (328, 354), (313, 352.5), (295, 353.5), (283, 356.5), (275, 358.5)], mask=inside)  # fmt: skip
    panel.stroke(line, [*mouth[0], *mouth[1]], [2.2, 2, 2.2, 2, 2.2])
    panel.stroke((240, 146, 130, 190), [(302, 425), (309, 426.5), (317, 424)], [0.6, 2, 0.6])
    panel.both(
        lambda side: girl_eye(
            panel,
            side,
            [(194, 285), (197, 274), (204, 264.5), (213, 257), (226, 252.5), (238, 252.5), (249, 257), (257, 265)],
            [(259, 276), (257, 289), (245, 293), (230, 297), (212, 300), (201, 295)],
            (
                [(172, 291), (183, 281), (188, 270), (197, 257), (208, 248.5), (222, 243.5), (235, 243.5)]
                + [(247, 247.5), (257, 255), (267, 270)],
                [(256, 264), (248, 257.5), (238, 253.5), (226, 253.5), (213, 258), (204, 265.5), (197, 275), (194, 286)],
            ),
            ([(172, 291), (184, 285), (194, 282)], [(196, 292), (203, 299)], [(192, 297), (182, 291)]),
            (232.5, 274, 23, 25),
            (227, 262, 6.6, 6),
            [(198, 299), (212, 301), (232, 297.5), (256, 291)],
            [(190, 252), (204, 241), (222, 236.5), (240, 238), (254, 246), (264, 258)],
            (
                [(197, 257), (178, 257)],
                [(190, 266), (173, 268)],
                [(208, 249), (195, 243)],
                [(226, 244), (222, 237)],
                [(206, 300), (200, 304)],
                [(218, 300), (214, 305)],
            ),
        )
    )
    # 普段より少し上げた眉
    girl_brows(panel, 9)


def girl_effort(panel):
    girl_calm(panel)
    girl_open_eyes(panel)
    # 悔しい顔より小さく食いしばった口
    panel.use(306.5, 958, 1.0)
    girl_grin(panel)
    panel.use(317, 400)
    panel.both(
        lambda _: panel.eyebrow(
            [(180, 334), (194, 327), (210, 325), (228, 328), (246, 335), (262, 342), (274, 346), (285, 353)],
            [(272, 352.5), (260, 349), (244, 342), (227, 335), (210, 331.5), (195, 332)],
        )
    )


def girl_sad(panel):
    panel.use(301.5, 975, 0.914)
    girl_blush(panel, 230, 1021)
    girl_nose(panel, 303, 1030)
    girl_grin(panel)

    def eye(side):
        girl_eye(
            panel,
            side,
            [(190, 978), (194, 973), (203, 968), (215, 965.5), (235, 965.5), (248, 969), (257, 976)],
            [(259, 984), (255, 993), (240, 996), (225, 997), (205, 995), (195, 987)],
            (
                [(165, 975), (178, 969), (185, 961), (196, 956), (215, 954.5), (235, 955.5), (250, 960), (261, 968), (271, 984)],
                [(258, 976), (248, 970), (235, 966.5), (215, 966.5), (203, 969), (194, 974), (189, 979)],
            ),
            ([(165, 975), (178, 973), (190, 975)], [(192, 983), (198, 990)], [(187, 987), (178, 979)]),
            (231, 976, 23.5, 22),
            (225, 971.5, 6.4, 4.4),
            [(200, 994), (212, 997), (234, 997.5), (256, 993)],
            [(186, 955), (202, 950.5), (224, 950), (244, 953), (258, 960), (268, 971)],
            (
                [(196, 958), (180, 953)],
                [(186, 964), (170, 960)],
                [(206, 956), (197, 948)],
            ),
        )
        # 涙
        tear = [(196, 990), (199, 999), (207, 1003), (218, 1001), (228, 996), (234, 991), (222, 989), (207, 988.5), (196, 990)]
        panel.fill((255, 246, 250, 205), tear)
        panel.stroke((176, 118, 132, 255), tear, [0.8, 1.3, 1.2, 0.8, 0.8])
        panel.stroke((255, 255, 255, 255), [(202, 994), (209, 998), (219, 996)], [1, 2.4, 1])

    panel.both(eye)
    panel.both(
        lambda _: panel.eyebrow(
            [(176, 933), (190, 931), (205, 932), (222, 936.5), (240, 939), (255, 938.5), (268, 935), (282, 928.5)],
            [(273, 940), (260, 944), (240, 944), (220, 941), (203, 936.5), (190, 934)],
        )
    )


BOY = (boy_normal, boy_blink, boy_happy, boy_effort, boy_sad)
GIRL = (girl_normal, girl_blink, girl_happy, girl_effort, girl_sad)


# 透明な部分にも近くの色を広げ、縮めたときに縁が黒ずむのを防止
def bleed(image):
    width, height = image.size
    result = image
    for size in (width // 4, width // 16, width // 64, 4):
        small = image.resize((size, max(1, size * height // width))).resize((width, height))
        solid = small.convert("RGB").convert("RGBA")
        solid.putalpha(0)
        empty = result.getchannel("A").point(lambda v: 255 if v == 0 else 0)
        found = small.getchannel("A").point(lambda v: 255 if v > 0 else 0)
        blank = result.convert("RGB").convert("L").point(lambda v: 255 if v == 0 else 0)
        result.paste(solid, (0, 0), ImageChops.multiply(ImageChops.multiply(empty, found), blank))
    return result


# 全部の表情を並べた、絵と眉の画像。眉は濃さだけ
def draw_faces(male, drop):
    ink = Image.new("RGBA", (COLUMNS * CELL, ROWS * CELL), (0, 0, 0, 0))
    # 眉はブラウザで塗り直すため、縦横とも半分の大きさ
    half = CELL // 2
    brow = Image.new("L", (COLUMNS * half, ROWS * half), 0)
    for i, (name, draw) in enumerate(zip(FACES, BOY if male else GIRL)):
        panel = Panel(drop if name == "happy" else 0)
        draw(panel)
        for sheet, drawing, cell in ((ink, panel.ink, CELL), (brow, panel.brow, half)):
            sheet.paste(drawing.resize((cell, cell), Image.Resampling.LANCZOS), (i % COLUMNS * cell, i // COLUMNS * cell))
    return bleed(ink), brow
