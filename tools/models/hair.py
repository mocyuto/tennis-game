"""先のとがった毛束を1本ずつ置いて作る髪

毛束の通り道は、見本の絵の正面と横顔をなぞった画素の位置で決める。奥行きは頭の丸みから求める
"""

import math
import random
from typing import NamedTuple

from PIL import Image, ImageDraw

from .maths import add, along, clamp, cross, lerp, minus, smooth, unit

# 毛束の画像の列。つやのある2種類、つやなし、影
SHINY, SHINY2, PLAIN, DARK = range(4)
TEXTURE = 512


class Head(NamedTuple):
    # 頭を覆う楕円の中心と半径 (m)
    center: tuple
    size: tuple
    # 見本の絵の、正面の中央と目の高さ、額の奥行きに当たる横顔の画素
    middle: float
    eye: float
    forehead: float
    side_eye: float
    # 直した後の目の高さと額の奥行き (m)、1 mあたりの画素
    height: float
    front: float
    scale: float
    # つやの帯の高さ (m)
    shine: float


BOY = Head((0, 1.65, -0.01), (0.085, 0.1, 0.108), 318, 404, 1297, 402, 1.603, -0.1155, 2080, 1.702)
GIRL = Head((0, 1.497, 0.01), (0.085, 0.102, 0.108), 317, 400, 1388, 395, 1.4485, -0.0965, 1900, 1.524)


class Chain(NamedTuple):
    """揺れる骨の並び"""

    name: str
    joints: list
    spring: dict


class Hair:
    """毛束の集まり。build_models.pyのShapeと同じ並びの値を持つ"""

    def __init__(self, head, seed):
        self.head = head
        self.dice = random.Random(seed)
        self.points, self.normals, self.uvs, self.joints, self.weights = [], [], [], [], []
        self.faces = {"Hair": []}
        self.chains = []

    # 頭の丸みに沿った点。azは正面が0で左が正、elは上が90。liftは頭からの浮き
    def on(self, az, el, lift=0.0):
        a, e = math.radians(az), math.radians(el)
        way = (-math.cos(e) * math.sin(a), math.sin(e), -math.cos(e) * math.cos(a))
        return [c + r * w * (1 + lift) for c, r, w in zip(self.head.center, self.head.size, way)]

    # 正面の絵の画素から求めた点
    def front(self, px, py, lift=0.0, back=0.0, least=0.0):
        head = self.head
        x, y = (head.middle - px) / head.scale, head.height - (py - head.eye) / head.scale
        across, up = (x - head.center[0]) / head.size[0], (y - head.center[1]) / head.size[1]
        deep = math.sqrt(max(least**2, (1 + lift) ** 2 - across**2 - up**2))
        # 目より下は、頭の丸みに沿って奥へ入れず、まっすぐ垂らす
        if up < 0:
            deep = max(deep, math.sqrt(max(0, (1 + lift) ** 2 - across**2)) * (1 + 0.1 * up))
        return [x, y, head.center[2] - head.size[2] * deep + back]

    # 横顔の絵の画素から求めた点。sideは1が左、-1が右
    def side(self, px, py, side, lift=0.0, out=0.0):
        head = self.head
        z, y = head.front + (px - head.forehead) / head.scale, head.height - (py - head.side_eye) / head.scale
        deep, up = (z - head.center[2]) / head.size[2], (y - head.center[1]) / head.size[1]
        wide = math.sqrt(max(0, (1 + lift) ** 2 - deep**2 - up**2))
        if up < 0:
            wide = max(wide, math.sqrt(max(0, (1 + lift) ** 2 - deep**2)) * (1 + 0.25 * up))
        return [-side * (head.size[0] * wide + out), y, z]

    # 頭の中心から見た外の向き
    def outward(self, point):
        way = [(p - c) / r**2 for p, c, r in zip(point, self.head.center, self.head.size)]
        # 頭より下では、真横を向かせる
        if way[1] < 0:
            way[1] *= 0.3
        return unit(way)

    def weigh(self, point, chain):
        if chain is None:
            return (0, 0, 0, 0), (1.0, 0.0, 0.0, 0.0)
        names = self.chains[chain]
        joints = names.joints
        base = 1 + sum(len(c.joints) - 1 for c in self.chains[:chain])
        # 骨の並びの上で一番近い位置
        best, at = math.inf, 0.0
        for i, (a, b) in enumerate(zip(joints, joints[1:])):
            way = minus(b, a)
            t = sum(p * q for p, q in zip(minus(point, a), way)) / sum(c * c for c in way)
            low = -1 if i == 0 else 0
            t = clamp(t, low, 1)
            far = math.dist(point, add(a, way, max(0, t)))
            if far < best:
                best, at = far, i + t
        at -= 0.5
        low = math.floor(at)
        share = at - low
        name = lambda k: 0 if k < 0 else base + min(k, len(joints) - 2)
        a, b = name(low), name(low + 1)
        if a == b:
            return (a, 0, 0, 0), (1.0, 0.0, 0.0, 0.0)
        return (a, b, 0, 0), (1 - share, share, 0.0, 0.0)

    # 毛束を1本足す。pathは根元から先まで、widthは一番太い所の幅 (m)
    def lock(self, path, width, tone=PLAIN, *, rings=13, root=0.6, taper=0.45, thick=0.22, chain=None, out=None, shine=None):
        head, dice = self.head, self.dice
        points = [along(path, i / (rings - 1)) for i in range(rings)]
        steps = [0.0]
        for a, b in zip(points, points[1:]):
            steps.append(steps[-1] + math.dist(a, b))
        length = steps[-1] or 1
        # つやの帯を横切る所を、画像のつやの位置に合わせる
        for i, (a, b) in enumerate(zip(points, points[1:])):
            if shine is None and a[1] >= head.shine > b[1]:
                shine = (steps[i] + (steps[i + 1] - steps[i]) * (a[1] - head.shine) / (a[1] - b[1])) / length
        if tone in (SHINY, SHINY2) and (shine is None or not 0.12 < shine < 0.85):
            tone = PLAIN
        flip = dice.random() < 0.5
        first = len(self.points)
        across = (-1.0, -0.55, 0.0, 0.55, 1.0)
        for i, point in enumerate(points):
            t = steps[i] / length
            way = minus(points[min(i + 1, rings - 1)], points[max(i - 1, 0)])
            normal = out(point) if out else self.outward(point)
            side = unit(cross(normal, way))
            normal = unit(cross(way, side))
            full = root + (1 - root) * smooth(t, 0, 0.3)
            if t > taper:
                full *= 1 - ((t - taper) / (1 - taper)) ** 1.35
            half = max(width * full / 2, 0.0002)
            v = t
            if tone in (SHINY, SHINY2):
                v = 0.5 * t / shine if t < shine else 0.5 + 0.5 * (t - shine) / (1 - shine)
            v = 0.004 + 0.992 * v
            bones, weights = self.weigh(point, chain)
            smooth_normal = self.outward(point)
            for top in (True, False):
                for s in across if top else (-1.0, 0.0, 1.0):
                    rise = (1 - s * s) * half * thick * (1 if top else -0.5)
                    at = add(add(point, side, s * half), normal, rise)
                    lean = add([c * (1.0 if top else -1.0) * (1.05 - abs(s)) for c in normal], side, s * 0.9)
                    self.points.append(at)
                    # 頭全体の丸みを混ぜ、細かい影の散らばりを抑える
                    self.normals.append(unit(add(unit(lean), smooth_normal, 0.7 if top else 0.0)))
                    u = 0.5 + s * 0.46 * (-1 if flip else 1)
                    self.uvs.append((((tone if top else DARK) + u) / 4, v))
                    self.joints.append(bones)
                    self.weights.append(weights)
        faces = self.faces["Hair"]
        for i in range(rings - 1):
            a, b = first + i * 8, first + i * 8 + 8
            for j in range(4):
                faces.extend((a + j, b + j, a + j + 1, b + j, b + j + 1, a + j + 1))
            for j in (5, 6):
                faces.extend((a + j + 1, b + j, a + j, a + j + 1, b + j + 1, b + j))

    # 毛束の隙間から頭が見えないようにする下地。edgeは向きごとの縁の高さ
    def cap(self, edge, lift=0.04):
        rows, columns = 9, 40
        first = len(self.points)
        for i in range(rows + 1):
            for j in range(columns):
                az = 360 * j / columns - 180
                el = lerp(89.9, edge(az), i / rows)
                point = self.on(az, el, lift)
                self.points.append(point)
                self.normals.append(self.outward(point))
                self.uvs.append(((DARK + 0.5) / 4, 0.3))
                self.joints.append((0, 0, 0, 0))
                self.weights.append((1.0, 0.0, 0.0, 0.0))
        for i in range(rows):
            for j in range(columns):
                a, b = first + i * columns + j, first + i * columns + (j + 1) % columns
                self.faces["Hair"].extend((a, a + columns, b, b, a + columns, b + columns))

    def jitter(self, amount):
        return self.dice.uniform(-amount, amount)


# 向きの角度ごとの値を左右対称に補間
def around(rows):
    def at(az):
        turn = abs((az + 180) % 360 - 180)
        for (a, x), (b, y) in zip(rows, rows[1:]):
            if turn <= b:
                return lerp(x, y, smooth(turn, a, b))
        return rows[-1][1]

    return at


SWAY = {
    "stiffiness": 4, "gravityPower": 0, "gravityDir": {"x": 0, "y": -1, "z": 0},
    "dragForce": 0.45, "center": -1, "hitRadius": 0.006,
}  # fmt: skip
TAIL_SWAY = {**SWAY, "stiffiness": 1.1, "gravityPower": 0.25, "dragForce": 0.4, "hitRadius": 0.03}


# 男の前髪。中央やや左の分け目から左右へ流す
def boy_fringe(hair):
    f = hair.front
    for side, name in ((-1, "R"), (1, "L")):
        joints = [f(350 + side * 75, 215, 0.12), f(350 + side * 100, 300, 0.16), f(350 + side * 105, 385, 0.2)]
        hair.chains.append(Chain(f"Hair{name}Fringe", joints, SWAY))
    left, right = len(hair.chains) - 2, len(hair.chains) - 1
    locks = [
        # 額の両脇
        (left, 0.0125, PLAIN, [(347, 250), (322, 206), (303, 248), (297, 305), (302, 345), (314, 377)]),
        (left, 0.0165, SHINY2, [(346, 236), (312, 192), (280, 232), (268, 300), (278, 350), (301, 392)]),
        (left, 0.018, SHINY, [(345, 222), (292, 176), (246, 226), (230, 300), (240, 350), (264, 388)]),
        (left, 0.019, SHINY2, [(343, 208), (275, 164), (216, 216), (196, 295), (202, 350), (228, 394)]),
        (left, 0.02, SHINY, [(341, 196), (255, 152), (186, 213), (162, 300), (168, 362), (192, 410)]),
        (left, 0.02, SHINY2, [(340, 186), (240, 146), (162, 213), (138, 310), (148, 385), (184, 444)]),
        (left, 0.009, DARK, [(330, 215), (285, 215), (252, 280), (250, 340), (268, 376)]),
        (left, 0.009, DARK, [(330, 215), (240, 215), (212, 290), (210, 350), (222, 384)]),
        (left, 0.009, DARK, [(330, 215), (220, 215), (178, 300), (180, 360), (196, 396)]),
        (right, 0.0125, PLAIN, [(353, 248), (380, 210), (398, 250), (405, 305), (400, 350), (385, 386)]),
        (right, 0.0165, SHINY2, [(355, 232), (392, 196), (420, 236), (431, 305), (428, 350), (414, 392)]),
        (right, 0.018, SHINY, [(357, 218), (408, 180), (450, 228), (462, 305), (453, 360), (432, 402)]),
        (right, 0.02, SHINY2, [(359, 205), (424, 168), (476, 222), (490, 310), (480, 375), (450, 424)]),
        (right, 0.02, SHINY, [(361, 194), (436, 160), (496, 222), (510, 320), (497, 395), (460, 450)]),
        (right, 0.009, DARK, [(370, 215), (405, 215), (418, 280), (416, 340), (402, 376)]),
        (right, 0.009, DARK, [(370, 215), (430, 215), (444, 290), (442, 350), (426, 394)]),
    ]
    for k, (chain, width, tone, path) in enumerate(locks):
        last = len(path) - 1
        base = 0.0 if tone == DARK else 0.03
        points = [
            f(x, y, (base + 0.03 + 0.13 * smooth(i / last, 0, 0.6) + 0.014 * (k % 3)) if i else 0, 0, 0.35)
            for i, (x, y) in enumerate(path)
        ]
        hair.lock(points, width * 1.15, tone, chain=chain, root=0.6, taper=0.5, rings=16)
    # 生え際
    for x in range(296, 408, 11):
        path = [f(x, 235, 0.05), f(x + hair.jitter(3), 262, 0.05), f(x + hair.jitter(7), 281, 0.035)]
        hair.lock(path, 0.009, DARK, rings=6, root=1, taper=0.3)
    # もみあげ
    for side in (-1, 1):
        for x, y, tip_x, tip_y in ((1462, 340, 1425, 430), (1478, 350, 1442, 446), (1492, 350, 1466, 470), (1512, 360, 1500, 448)):  # fmt: skip
            path = [hair.side(x + 20, y - 90, side, 0.06), hair.side(x, y, side, 0.05), hair.side(tip_x, tip_y, side, 0.0, 0.004)]  # fmt: skip
            hair.lock(path, 0.013, DARK, rings=8)


# 男の短い髪。つむじから広がり、毛先が外へ跳ねる
def boy_short(hair):
    hair.cap(around([(0, 14), (28, 12), (52, -4), (80, -14), (120, -38), (180, -46)]))
    boy_fringe(hair)
    f, s = hair.front, hair.side
    # 正面から見える、頭の上と横の跳ね
    tufts = [
        (0.014, [(368, 175, 0.0), (374, 115, 0.05), (356, 76, 0.1), (336, 58, 0.1), (316, 55, 0.08)]),
        (0.012, [(372, 175, 0.0), (400, 135, 0.05), (419, 107, 0.1), (414, 88, 0.1), (400, 78, 0.08)]),
        (0.017, [(358, 165, 0.02), (318, 88, 0.06), (268, 68, 0.12), (226, 85, 0.14)]),
        (0.019, [(356, 170, 0.04), (300, 100, 0.08), (232, 92, 0.14), (183, 127, 0.16)]),
        (0.02, [(354, 178, 0.06), (278, 122, 0.12), (196, 134, 0.18), (150, 158, 0.22), (132, 142, 0.24), (131, 118, 0.26)]),
        (0.02, [(352, 186, 0.08), (250, 140, 0.16), (150, 158, 0.22), (104, 178, 0.24), (85, 212, 0.26)]),
        (0.018, [(350, 195, 0.1), (240, 165, 0.16), (150, 190, 0.22), (96, 238, 0.26)]),
        (0.02, [(345, 205, 0.1), (215, 190, 0.18), (130, 240, 0.24), (84, 266, 0.28), (60, 258, 0.3), (48, 237, 0.32)]),
        (0.018, [(300, 205, 0.12), (175, 235, 0.2), (100, 284, 0.28), (54, 283, 0.3)]),
        (0.019, [(270, 215, 0.12), (160, 270, 0.2), (98, 316, 0.28), (62, 324, 0.3), (34, 314, 0.34)]),
        (0.017, [(240, 235, 0.12), (140, 300, 0.2), (90, 335, 0.26), (74, 372, 0.28)]),
        (0.017, [(362, 170, 0.04), (404, 128, 0.08), (444, 126, 0.14), (474, 146, 0.16)]),
        (0.02, [(364, 178, 0.06), (424, 144, 0.12), (478, 166, 0.18), (506, 166, 0.22), (518, 142, 0.24)]),
        (0.018, [(366, 188, 0.08), (440, 160, 0.14), (490, 178, 0.18), (510, 194, 0.2)]),
        (0.02, [(368, 198, 0.1), (456, 182, 0.18), (506, 214, 0.24), (534, 216, 0.28), (547, 196, 0.3)]),
        (0.02, [(372, 210, 0.1), (470, 200, 0.18), (530, 236, 0.24), (557, 302, 0.28)]),
        (0.018, [(400, 215, 0.12), (490, 250, 0.2), (536, 300, 0.26), (555, 316, 0.28)]),
        (0.019, [(420, 225, 0.12), (492, 280, 0.2), (530, 326, 0.26), (552, 338, 0.3), (571, 326, 0.34)]),
        (0.017, [(440, 245, 0.12), (508, 310, 0.2), (538, 355, 0.24), (541, 400, 0.26)]),
    ]  # fmt: skip
    for k, (width, path) in enumerate(tufts):
        # 上の束ほど後ろへ寄せ、立体的に重ねる
        back = [0.03 * smooth(230 - y, 0, 110) * (i / len(path)) for i, (_, y, _) in enumerate(path)]
        # 頭の丸みから離れる毛先ほど外へ
        far = [0.13 * smooth(i / (len(path) - 1), 0.3, 1) for i in range(len(path))]
        points = [f(x + (x - 350) * k, y - (250 - y) * k, lift, b) for (x, y, lift), b, k in zip(path, back, far)]
        # 正面から幅が見える向き
        face = lambda p: unit(add(hair.outward(p), (0, 0, -1), 0.9))
        hair.lock(points, width * 1.35, SHINY if k % 2 else SHINY2, root=0.6, taper=0.4, thick=0.4, out=face)
    # 横から見える、頭の上の跳ね。値は、太さ、中央からのずれ、通り道
    crest = [
        (0.024, 0.0, [(1580, 190), (1572, 130), (1548, 86), (1498, 57)]),
        (0.024, 0.012, [(1550, 185), (1518, 118), (1462, 74), (1384, 86)]),
        (0.022, 0.03, [(1500, 175), (1450, 125), (1400, 100), (1362, 118)]),
        (0.024, -0.006, [(1590, 190), (1605, 130), (1632, 103), (1662, 112)]),
        (0.026, 0.018, [(1600, 200), (1650, 145), (1690, 142), (1708, 174)]),
        (0.026, 0.008, [(1630, 220), (1690, 188), (1730, 194), (1748, 170)]),
    ]
    for side in (-1, 1):
        for k, (width, shift, path) in enumerate(crest):
            if shift <= 0 and side > 0:
                continue
            points = [s(x + hair.jitter(5), y - 16 * i, side, 0, shift) for i, (x, y) in enumerate(path)]
            face = lambda p: unit(add(hair.outward(p), (-side, 0, 0), 1.6))
            hair.lock(points, width, PLAIN, root=0.7, taper=0.35, thick=0.5, out=face)

    # 横顔から見える束。左右で少しずらす
    sides = [
        (0.021, SHINY, [(1455, 172, 0.06), (1500, 196, 0.12), (1545, 246, 0.17), (1592, 290, 0.19)]),
        (0.022, SHINY2, [(1475, 160, 0.06), (1560, 190, 0.13), (1622, 262, 0.18), (1698, 322, 0.2)]),
        (0.02, SHINY, [(1440, 196, 0.05), (1480, 262, 0.11), (1525, 316, 0.14), (1552, 322, 0.18)]),
        (0.021, PLAIN, [(1440, 230, 0.05), (1480, 320, 0.1), (1520, 372, 0.12), (1568, 394, 0.16)]),
        (0.022, PLAIN, [(1480, 250, 0.06), (1545, 320, 0.12), (1600, 360, 0.14), (1628, 405, 0.18)]),
        (0.021, PLAIN, [(1530, 240, 0.07), (1610, 310, 0.13), (1655, 370, 0.16), (1674, 428, 0.2)]),
        (0.02, DARK, [(1500, 300, 0.04), (1560, 380, 0.07), (1590, 440, 0.08), (1605, 500, 0.08)]),
        (0.019, DARK, [(1560, 330, 0.04), (1575, 440, 0.05), (1565, 510, 0.0), (1547, 560, -0.05)]),
        (0.019, DARK, [(1580, 330, 0.04), (1600, 450, 0.05), (1592, 530, 0.0), (1572, 582, -0.05)]),
        (0.019, DARK, [(1600, 330, 0.04), (1625, 450, 0.05), (1618, 540, 0.0), (1604, 602, -0.05)]),
    ]
    for side in (-1, 1):
        for width, tone, path in sides:
            shift = hair.jitter(7), hair.jitter(7)
            points = [s(x + shift[0], y + shift[1], side, lift) for x, y, lift in path]
            hair.lock(points, width * 1.4, tone, root=0.6, taper=0.48)

    # 後ろ。上から順に重ね、毛先を交互に跳ねさせる
    rows = [
        # 数、根元と毛先の高さ、毛先の浮き、太さ、色
        (11, 66, 34, 0.34, 0.025, None),
        (12, 56, 8, 0.32, 0.027, None),
        (13, 40, -14, 0.28, 0.026, PLAIN),
        (12, 18, -36, 0.2, 0.024, DARK),
    ]
    for row, (count, high, low, lift, width, tone) in enumerate(rows):
        for k in range(count):
            az = lerp(74, 286, (k + 0.5 * (row % 2)) / (count - 1 + 0.5)) + hair.jitter(4)
            bend = (1 if k % 2 else -1) * (7 + hair.jitter(3))
            drop = hair.jitter(5)
            path = [
                hair.on(lerp(180, az, 0.7), high, 0.03),
                hair.on(az, lerp(high, low, 0.36), 0.12),
                hair.on(az + bend * 0.4, lerp(high, low, 0.72) + drop, 0.17),
                hair.on(az + bend, low + 6 + drop, lerp(0.17, lift, 0.55)),
                hair.on(az + bend * 1.8, low + 4 + drop, lift),
            ]
            shade = tone if tone is not None else (SHINY if k % 2 else SHINY2)
            hair.lock(path, width * 1.35, shade, root=0.6, taper=0.45)
    # 襟足
    c = hair.head.center
    for k in range(11):
        turn = math.radians(lerp(-74, 74, k / 10) + hair.jitter(3))
        flat = math.sin(turn), math.cos(turn)
        ring = lambda wide, deep, y: [c[0] + wide * flat[0], y, c[2] + deep * flat[1]]
        low = 1.514 + 0.014 * abs(math.sin(turn)) + hair.jitter(0.006)
        path = [ring(0.09, 0.102, 1.63), ring(0.084, 0.098, 1.588), ring(0.066, 0.076, 1.55), ring(0.063, 0.07, low)]
        hair.lock(path, 0.027, DARK, root=0.8, taper=0.5)


# 女の前髪。中央の分け目から細い束を左右へ流す
def girl_fringe(hair):
    f = hair.front
    for side, name in ((-1, "R"), (1, "L")):
        joints = [f(309 + side * 130, 330, 0.12), f(309 + side * 146, 440, 0.12), f(309 + side * 156, 540, 0.12), f(309 + side * 140, 625, 0.12)]  # fmt: skip
        hair.chains.append(Chain(f"Hair{name}Side", joints, SWAY))
    left = len(hair.chains) - 2
    # 見て左の束の座標。右は分け目で折り返す。値は、揺れるか、太さ、色、浮き、後ろへ流す量、通り道
    locks = [
        # 耳の前に垂れる束
        (True, 0.017, SHINY, 0.1, 0.0, [(290, 172), (205, 235), (168, 350), (152, 450), (139, 540), (154, 616), (202, 651)]),
        (True, 0.006, PLAIN, 0.12, 0.0, [(290, 180), (212, 265), (174, 390), (177, 480), (195, 538), (214, 561)]),
        (True, 0.0065, PLAIN, 0.12, 0.0, [(285, 180), (195, 270), (160, 400), (134, 480), (115, 550), (121, 596), (151, 617)]),
        # 頬へ流れる束
        (False, 0.026, SHINY, 0.12, 0.075, [(303, 138), (208, 128), (124, 218), (82, 326), (78, 418), (114, 499)]),
        (False, 0.029, SHINY2, 0.12, 0.052, [(304, 146), (214, 136), (142, 232), (116, 330), (120, 410), (148, 480)]),
        (False, 0.028, SHINY, 0.12, 0.036, [(304, 150), (219, 141), (151, 233), (127, 330), (127, 390), (146, 436)]),
        (False, 0.03, PLAIN, 0.1, 0.05, [(304, 148), (216, 139), (150, 220), (136, 300), (140, 360), (156, 402)]),
        (False, 0.029, SHINY2, 0.13, 0.016, [(305, 154), (224, 146), (160, 234), (138, 330), (141, 395), (160, 440), (192, 455)]),
        (False, 0.025, SHINY, 0.15, 0.0, [(306, 162), (234, 156), (180, 242), (162, 330), (170, 405), (194, 450), (228, 472)]),
        (False, 0.02, SHINY2, 0.15, 0.0, [(307, 170), (246, 164), (206, 244), (190, 316), (188, 362), (205, 403)]),
        (False, 0.016, SHINY, 0.16, 0.0, [(308, 178), (264, 168), (232, 238), (218, 306), (212, 350), (225, 389)]),
        # 額にかかる細い束
        (False, 0.0075, PLAIN, 0.16, 0.0, [(308, 190), (274, 180), (247, 248), (243, 310), (259, 352), (293, 391)]),
        (False, 0.0115, PLAIN, 0.15, 0.0, [(309, 184), (284, 168), (266, 230), (262, 292), (272, 340), (299, 379)]),
        # 浮いた細い毛
        (False, 0.0045, PLAIN, 0.15, 0.0, [(302, 150), (222, 112), (140, 180), (88, 270), (58, 350), (64, 414), (98, 466)]),
    ]  # fmt: skip
    # 正面からも幅が見える向き
    toward = lambda p: unit(add(hair.outward(p), (0, 0, -1), 0.6))
    for side in (-1, 1):
        for k, (sway, width, tone, lift, back, path) in enumerate(locks):
            last = len(path) - 1
            points = []
            for i, (x, y) in enumerate(path):
                x = 309 + (x - 309) * (-side) + (0 if i == 0 else hair.jitter(3))
                up = lerp(0.1, lift, smooth(i / last, 0, 0.4)) + 0.006 * (k % 3) if i else 0
                points.append(f(x, y, up, back * smooth(i / last, 0.1, 0.65), 0.42))
            chain = left + (side > 0) if sway else None
            hair.lock(points, width, tone, rings=18, root=0.55, taper=0.4, chain=chain, out=toward)
    # 生え際
    for x in range(268, 352, 9):
        path = [f(x, 140, 0.03), f(x, 195, 0.055), f(x + hair.jitter(3), 220, 0.05), f(x + (309 - x) * 0.1, 238 + hair.jitter(5), 0.035)]
        hair.lock(path, 0.0085, DARK, rings=8, root=1, taper=0.5)


# 女の短い髪。毛先が内へ巻くボブ
def girl_short(hair):
    hair.cap(around([(0, 24), (22, 22), (50, 4), (80, -8), (120, -40), (180, -46)]))
    girl_fringe(hair)
    for row, (count, reach, wide, tone) in enumerate(((17, 0.0, 0.0, DARK), (17, 0.006, 0.05, None), (15, 0.02, 0.1, None))):
        for k in range(count):
            az = lerp(62, 298, (k + 0.5) / count) + hair.jitter(3)
            low = 1.366 + reach + hair.jitter(0.006)
            c, r = hair.head.center, hair.head.size
            turn = math.radians(az)
            spot = lambda scale, y: [c[0] - r[0] * scale * math.sin(turn), y, c[2] - r[2] * scale * math.cos(turn)]
            path = [
                hair.on(lerp(180, az, 0.55), 78, 0.03 + wide * 0.5),
                hair.on(az, 42, 0.09 + wide),
                hair.on(az, 6, 0.13 + wide),
                spot(1.13 + wide, 1.44),
                spot(1.04 + wide, 1.395),
                spot(0.8 + wide, low),
            ]
            shade = tone if tone is not None else (SHINY if k % 2 else SHINY2)
            hair.lock(path, 0.031, shade, root=0.4, taper=0.62, rings=16)


# 結び目へ向かって引き上げた髪と、結んだ房
def pony(hair, knot, tail, edge):
    # 下地の縁は、生え際の束の下に隠れる高さ
    hair.cap(lambda az: edge(az) + 7 * smooth(abs(az), 45, 60))
    c, r = hair.head.center, hair.head.size
    goal = unit([(k - a) / b for k, a, b in zip(knot, c, r)])
    # 根元の向きと高さ。前は前髪の下、横と後ろは生え際
    roots = [(az, 60, 0.03) for az in range(-48, 49, 12)]
    roots += [(az, lerp(edge(az), 50, 0.42), 0.03) for az in range(-172, 181, 11)]
    roots += [(az, edge(az) - 1, 0.0) for az in range(-180, 180, 6) if abs(az) > 50]
    for k, (az, el, low) in enumerate(roots):
        a, e = math.radians(az + hair.jitter(2)), math.radians(el + hair.jitter(1.5))
        start = [-math.cos(e) * math.sin(a), math.sin(e), -math.cos(e) * math.cos(a)]
        angle = math.acos(clamp(sum(p * q for p, q in zip(start, goal)), -1, 1))
        path = []
        for i in range(8):
            t = i / 7
            # 球の上を回り込む道
            way = unit(add([p * math.sin((1 - t) * angle) for p in start], goal, math.sin(t * angle)))
            lift = lerp(low, 0.055, smooth(t, 0, 0.25)) + 0.025 * math.sin(t * math.pi) + 0.004 * (k % 3)
            path.append([b + q * w * (1 + lift) for b, q, w in zip(c, r, way)])
        shade = (SHINY, PLAIN, SHINY2, PLAIN)[k % 4]
        hair.lock(path, 0.027, shade, root=0.8 if low else 0.25, taper=0.75, rings=14, shine=0.45 + hair.jitter(0.12))

    chain = len(hair.chains)
    joints = [along(tail, i / 6) for i in range(7)]
    hair.chains.append(Chain("HairTail", joints, TAIL_SWAY))
    radius = [(0, 0.02), (0.1, 0.03), (0.3, 0.042), (0.5, 0.044), (0.62, 0.05), (0.8, 0.044), (1, 0.012)]

    def spot(t, turn, far):
        point = along(tail, t)
        way = unit(minus(along(tail, min(1, t + 0.02)), along(tail, max(0, t - 0.02))))
        right = unit(cross(way, (0.3, 0.2, 1)))
        up = cross(right, way)
        for (a, x), (b, y) in zip(radius, radius[1:]):
            if a <= t <= b:
                far *= lerp(x, y, (t - a) / (b - a))
                break
        return add(add(point, right, math.cos(turn) * far), up, math.sin(turn) * far)

    core = [along(tail, i / 60) for i in range(61)]

    def out(point):
        return unit(minus(point, min(core, key=lambda m: math.dist(m, point))))

    # 内側から外側へ重ねる
    for count, far, width, tones in ((7, 0.45, 0.046, (DARK, DARK)), (9, 0.85, 0.042, (SHINY, PLAIN)), (7, 1.1, 0.024, (SHINY2, PLAIN)), (4, 1.3, 0.006, (PLAIN, PLAIN))):  # fmt: skip
        for k in range(count):
            turn = math.tau * (k + hair.dice.random() * 0.6) / count
            reach = hair.dice.uniform(0.8, 1.0)
            wave = hair.dice.uniform(0.5, 1.1) * (1 if k % 2 else -1)
            path = []
            for i in range(13):
                t = i / 12 * reach
                # 毛先は外へ広がる
                wide = far * (1 + 0.26 * math.sin(t * 11 + k * 2)) + 0.45 * smooth(i / 12, 0.75, 1) * (k % 3)
                path.append(spot(t, turn + wave * math.sin(t * 5), wide))
            hair.lock(path, width, tones[k % 2], rings=30, root=0.5, taper=0.55, chain=chain, out=out, shine=hair.dice.uniform(0.22, 0.6))


GIRL_KNOT = (-0.006, 1.6, 0.048)
GIRL_TAIL = [
    GIRL_KNOT, (-0.014, 1.634, 0.068), (-0.032, 1.63, 0.112), (-0.05, 1.584, 0.142), (-0.056, 1.52, 0.15),
    (-0.05, 1.456, 0.138), (-0.052, 1.392, 0.13), (-0.064, 1.33, 0.144), (-0.062, 1.272, 0.156), (-0.044, 1.226, 0.146),
]  # fmt: skip


def rise(tail, by, back):
    return [(x, y + by, z + back) for x, y, z in tail]


BOY_KNOT = (-0.006, 1.745, 0.032)
BOY_TAIL = rise(GIRL_TAIL, BOY_KNOT[1] - GIRL_KNOT[1], BOY_KNOT[2] - GIRL_KNOT[2])


def girl_pony(hair):
    edge = around([(0, 24), (22, 22), (50, 2), (75, -10), (95, -20), (130, -48), (180, -54)])
    pony(hair, GIRL_KNOT, GIRL_TAIL, edge)
    girl_fringe(hair)
    # うなじの後れ毛
    f = hair.front
    for side in (-1, 1):
        for path in ([(262, 545), (232, 545), (214, 566), (220, 590)], [(262, 552), (240, 556), (227, 580), (236, 600)]):
            points = [f(309 + (x - 309) * -side, y, 0, 0.115) for x, y in path]
            hair.lock(points, 0.003, PLAIN, rings=9, out=lambda _: [0, 0, -1])


def boy_pony(hair):
    edge = around([(0, 14), (28, 12), (52, -4), (75, -8), (95, -22), (130, -48), (180, -54)])
    pony(hair, BOY_KNOT, BOY_TAIL, edge)
    boy_fringe(hair)


def make_hair(male, style):
    hair = Hair(BOY if male else GIRL, 7)
    {(True, "short"): boy_short, (True, "pony"): boy_pony, (False, "short"): girl_short, (False, "pony"): girl_pony}[
        male, style
    ](hair)
    return hair


# 毛束の画像。赤が明るさ(128で等倍)
def paint_locks(male):
    size, fine = TEXTURE, 3
    image = Image.new("L", (size * fine, size * fine), 128)
    draw = ImageDraw.Draw(image)
    dice = random.Random(11)
    column = size * fine // 4

    def tone(shade):
        return round(clamp(shade, 0, 1.99) * 128)

    shadow, streak, shine = (0.42, 0.66, 1.95) if male else (0.52, 0.78, 1.72)

    def shape(k, points, shade):
        draw.polygon([((k + x) * column, y * size * fine) for x, y in points], fill=tone(shade))

    for k in range(4):
        dark = k == DARK
        if dark:
            shape(k, [(0, 0), (1, 0), (1, 1), (0, 1)], shadow)
        # 細い毛の筋
        for _ in range(7 if male else 16):
            x, wide = dice.uniform(0.08, 0.92), dice.uniform(0.006, 0.02)
            top, low = dice.uniform(0.15, 0.6), dice.uniform(0.7, 0.98)
            bright = not male and dice.random() < 0.35
            shade = (shadow * 1.35 if dark else 1.22 if bright else streak)
            shape(k, [(x - wide, top + 0.1), (x, top), (x + wide, top + 0.1), (x + wide * 0.6, low - 0.1), (x, low), (x - wide * 0.6, low - 0.1)], shade)  # fmt: skip
        if dark:
            continue
        # 根元から伸びる影のくさび
        wedges = ((0.12, 0.13, 0.4), (0.42, 0.16, 0.27), (0.72, 0.13, 0.36), (0.95, 0.12, 0.62))
        for x, wide, low in ((0.3, 0.14, 0.22), (0.94, 0.16, 0.5)) if male else wedges:
            low += dice.uniform(-0.05, 0.05)
            shape(k, [(x - wide, 0), (x + wide, 0), (x + 0.02, low)], shadow)
        # 片側の縁の影
        shape(k, [(1, 0.5), (0.86, 0.62), (0.8, 0.8), (0.9, 1), (1, 1)], streak if male else streak * 0.95)
        if k == PLAIN:
            continue
        # つや
        if male:
            up = k == SHINY
            band = [(0.06, 0.5), (0.24, 0.41), (0.3, 0.49), (0.52, 0.38), (0.56, 0.47), (0.8, 0.4), (0.7, 0.53), (0.6, 0.6), (0.5, 0.52), (0.36, 0.63), (0.28, 0.54)]  # fmt: skip
            shape(k, band if up else [(1 - x, y + 0.02) for x, y in band], shine)
        else:
            top, low = [], []
            for i in range(13):
                x = 0.06 + 0.88 * i / 12
                near = 1 - abs(x - 0.5) * 0.9
                top.append((x, 0.5 - (0.1 * near if i % 2 else 0.02) * dice.uniform(0.6, 1.2)))
                low.append((x, 0.5 + (0.11 * near if i % 2 == 0 else 0.02) * dice.uniform(0.6, 1.2)))
            shape(k, top + low[::-1], shine)
    image = image.resize((size, size), Image.Resampling.LANCZOS)
    empty = Image.new("L", image.size, 0)
    return Image.merge("RGBA", (image, empty, empty, Image.new("L", image.size, 255)))
