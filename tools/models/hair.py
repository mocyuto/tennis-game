"""先のとがった太い毛束を重ねて作る髪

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
        head = self.head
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
        # 影の付く側を、下か外の縁にそろえる
        middle = points[rings // 2]
        edge = unit(cross(out(middle) if out else self.outward(middle), minus(points[rings // 2 + 1], middle)))
        flip = edge[1] - 0.6 * math.copysign(edge[0], edge[0] * middle[0]) > 0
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
                    # 頭全体の丸みを主にして、影を大きくまとめる
                    self.normals.append(unit(add(smooth_normal, unit(lean), 0.3)) if top else unit(lean))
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

    # 毛束の隙間から頭が見えないようにする下地。edgeは向きごとの縁の高さ、darkはこの高さより下を影の色にする角度
    def cap(self, edge, lift=0.04, dark=55):
        rows, columns = 9, 40
        first = len(self.points)
        for i in range(rows + 1):
            for j in range(columns):
                az = 360 * j / columns - 180
                el = lerp(89.9, edge(az), i / rows)
                point = self.on(az, el, lift)
                self.points.append(point)
                self.normals.append(self.outward(point))
                self.uvs.append((((DARK if el < dark else PLAIN) + 0.3) / 4, 0.3))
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
        (left, 0.034, SHINY2, [(347, 240), (312, 194), (280, 240), (268, 300), (276, 350), (304, 396)]),
        (left, 0.044, SHINY, [(345, 215), (270, 166), (220, 220), (202, 298), (208, 352), (240, 400)]),
        (left, 0.046, SHINY2, [(341, 192), (245, 148), (168, 215), (144, 305), (152, 378), (190, 442)]),
        (right, 0.032, SHINY2, [(354, 236), (388, 198), (412, 240), (421, 305), (415, 350), (394, 392)]),
        (right, 0.042, SHINY, [(358, 212), (414, 172), (458, 226), (473, 308), (465, 366), (440, 412)]),
        (right, 0.04, SHINY2, [(361, 194), (438, 158), (500, 222), (513, 320), (500, 395), (462, 450)]),
    ]
    for k, (chain, width, tone, path) in enumerate(locks):
        last = len(path) - 1
        points = [
            f(x, y, (0.06 + 0.13 * smooth(i / last, 0, 0.6) + 0.014 * (k % 3)) if i else 0, 0, 0.35)
            for i, (x, y) in enumerate(path)
        ]
        hair.lock(points, width, tone, chain=chain, root=0.6, taper=0.5, rings=16)
    # もみあげ
    for side in (-1, 1):
        for x, y, tip_x, tip_y in ((1468, 340, 1434, 442), (1498, 350, 1472, 468)):
            path = [hair.side(x + 20, y - 90, side, 0.06), hair.side(x, y, side, 0.05), hair.side(tip_x, tip_y, side, 0.0, 0.004)]  # fmt: skip
            hair.lock(path, 0.026, DARK, rings=8)


# 男の短い髪。つむじから広がり、毛先が外へ跳ねる
def boy_short(hair):
    hair.cap(around([(0, 14), (28, 12), (52, -4), (80, -14), (120, -38), (180, -46)]))
    boy_fringe(hair)
    f, s = hair.front, hair.side
    # 正面から見える、頭の上と横の跳ね
    tufts = [
        (0.032, [(370, 175, 0.0), (388, 118, 0.05), (378, 76, 0.1), (348, 54, 0.1)]),
        (0.038, [(357, 165, 0.03), (305, 92, 0.07), (245, 74, 0.13), (194, 98, 0.15)]),
        (0.044, [(354, 178, 0.06), (278, 122, 0.12), (196, 134, 0.18), (150, 150, 0.22), (126, 120, 0.26)]),
        (0.044, [(350, 192, 0.09), (242, 152, 0.16), (148, 176, 0.22), (90, 216, 0.26)]),
        (0.046, [(330, 205, 0.11), (205, 202, 0.18), (120, 250, 0.24), (74, 266, 0.28), (46, 238, 0.32)]),
        (0.044, [(270, 215, 0.12), (155, 272, 0.2), (94, 320, 0.28), (46, 318, 0.32)]),
        (0.04, [(240, 235, 0.12), (140, 300, 0.2), (92, 340, 0.26), (74, 380, 0.28)]),
        (0.038, [(363, 172, 0.04), (412, 130, 0.1), (462, 132, 0.15), (494, 156, 0.17)]),
        (0.044, [(366, 186, 0.08), (440, 156, 0.14), (496, 172, 0.2), (522, 142, 0.25)]),
        (0.044, [(369, 200, 0.1), (458, 184, 0.18), (512, 218, 0.24), (548, 198, 0.3)]),
        (0.044, [(400, 212, 0.12), (482, 228, 0.2), (534, 284, 0.26), (560, 314, 0.28)]),
        (0.04, [(430, 235, 0.12), (500, 296, 0.2), (534, 345, 0.26), (566, 332, 0.33)]),
    ]
    for k, (width, path) in enumerate(tufts):
        # 上の束ほど後ろへ寄せ、立体的に重ねる
        back = [0.03 * smooth(230 - y, 0, 110) * (i / len(path)) for i, (_, y, _) in enumerate(path)]
        # 頭の丸みから離れる毛先ほど外へ
        far = [0.13 * smooth(i / (len(path) - 1), 0.3, 1) for i in range(len(path))]
        points = [f(x + (x - 350) * k, y - (250 - y) * k, lift, b) for (x, y, lift), b, k in zip(path, back, far)]
        # 正面から幅が見える向き
        face = lambda p: unit(add(hair.outward(p), (0, 0, -1), 0.9))
        hair.lock(points, width, SHINY if k % 2 else SHINY2, root=0.6, taper=0.4, thick=0.3, out=face)
    # 横から見える、頭の上の跳ね。値は、太さ、中央からのずれ、通り道
    crest = [
        (0.036, 0.0, [(1580, 190), (1572, 130), (1548, 86), (1498, 57)]),
        (0.038, 0.014, [(1545, 185), (1505, 118), (1445, 80), (1372, 98)]),
        (0.042, 0.012, [(1615, 210), (1670, 162), (1716, 160), (1742, 178)]),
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
        (0.05, SHINY, [(1455, 172, 0.06), (1500, 200, 0.12), (1550, 254, 0.17), (1598, 298, 0.19)]),
        (0.054, SHINY2, [(1475, 165, 0.06), (1565, 195, 0.13), (1632, 268, 0.18), (1704, 330, 0.2)]),
        (0.048, PLAIN, [(1440, 220, 0.05), (1482, 310, 0.1), (1522, 366, 0.13), (1564, 390, 0.17)]),
        (0.054, PLAIN, [(1500, 245, 0.06), (1575, 318, 0.12), (1628, 368, 0.15), (1658, 424, 0.19)]),
        (0.05, DARK, [(1572, 330, 0.04), (1592, 440, 0.05), (1582, 520, 0.0), (1562, 580, -0.05)]),
    ]
    for side in (-1, 1):
        for width, tone, path in sides:
            shift = hair.jitter(7), hair.jitter(7)
            points = [s(x + shift[0], y + shift[1], side, lift) for x, y, lift in path]
            hair.lock(points, width, tone, root=0.6, taper=0.48)

    # 後ろ。上から順に重ね、毛先を交互に跳ねさせる
    rows = [
        # 数、根元と毛先の高さ、毛先の浮き、太さ、色
        (6, 66, 34, 0.32, 0.066, None),
        (7, 56, 8, 0.3, 0.07, None),
        (7, 40, -14, 0.26, 0.068, PLAIN),
        (6, 18, -36, 0.2, 0.066, DARK),
    ]
    for row, (count, high, low, lift, width, tone) in enumerate(rows):
        for k in range(count):
            az = lerp(74, 286, (k + 0.5 * (row % 2)) / (count - 1 + 0.5)) + hair.jitter(4)
            bend = (1 if k % 2 else -1) * (7 + hair.jitter(3))
            drop = hair.jitter(5)
            # 上の段ほど、また1つおきに浮かせ、束どうしが食い込むのを防止
            over = 0.025 * (3 - row) + 0.025 * (k % 2)
            path = [
                hair.on(lerp(180, az, 0.7), high, 0.03 + over),
                hair.on(az, lerp(high, low, 0.36), 0.1 + over),
                hair.on(az + bend * 0.4, lerp(high, low, 0.72) + drop, 0.14 + over),
                hair.on(az + bend, low + 6 + drop, lerp(0.14, lift, 0.55) + over),
                hair.on(az + bend * 1.8, low + 4 + drop, lift + over),
            ]
            shade = tone if tone is not None else (SHINY if k % 2 else SHINY2)
            hair.lock(path, width, shade, root=0.6, taper=0.45)
    # 襟足
    c = hair.head.center
    for k in range(6):
        turn = math.radians(lerp(-70, 70, k / 5) + hair.jitter(3))
        flat = math.sin(turn), math.cos(turn)
        ring = lambda wide, deep, y: [c[0] + wide * flat[0], y, c[2] + deep * flat[1]]
        low = 1.514 + 0.014 * abs(math.sin(turn)) + hair.jitter(0.006)
        path = [ring(0.09, 0.102, 1.63), ring(0.084, 0.098, 1.588), ring(0.066, 0.076, 1.55), ring(0.063, 0.07, low)]
        hair.lock(path, 0.05, DARK, root=0.8, taper=0.5)


# 女の前髪。中央の分け目から左右へ流す
def girl_fringe(hair):
    f = hair.front
    for side, name in ((-1, "R"), (1, "L")):
        joints = [f(309 + side * 130, 330, 0.12), f(309 + side * 146, 440, 0.12), f(309 + side * 156, 540, 0.12), f(309 + side * 140, 625, 0.12)]  # fmt: skip
        hair.chains.append(Chain(f"Hair{name}Side", joints, SWAY))
    left = len(hair.chains) - 2
    # 見て左の束の座標。右は分け目で折り返す。値は、揺れるか、太さ、色、浮き、後ろへ流す量、通り道
    locks = [
        # 耳の前に垂れる束
        (True, 0.028, SHINY, 0.1, 0.0, [(290, 172), (205, 235), (168, 350), (150, 450), (138, 540), (154, 616), (202, 651)]),
        # 頬へ流れる束
        (False, 0.05, SHINY, 0.12, 0.066, [(303, 138), (208, 128), (122, 218), (84, 326), (84, 418), (120, 499)]),
        (False, 0.05, SHINY2, 0.12, 0.036, [(304, 148), (216, 139), (146, 232), (122, 330), (126, 400), (152, 456)]),
        (False, 0.044, SHINY, 0.14, 0.008, [(306, 158), (230, 150), (170, 238), (152, 330), (160, 402), (198, 464)]),
        # 額にかかる束
        (False, 0.036, SHINY2, 0.155, 0.0, [(308, 172), (254, 164), (214, 242), (200, 316), (204, 366), (234, 412)]),
        (False, 0.022, SHINY, 0.16, 0.0, [(309, 186), (280, 172), (258, 238), (253, 302), (265, 348), (298, 388)]),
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


# 女の短い髪。毛先が内へ巻くボブ
def girl_short(hair):
    hair.cap(around([(0, 24), (22, 22), (50, 4), (80, -8), (120, -40), (180, -46)]))
    girl_fringe(hair)
    for row, (count, reach, wide, tone) in enumerate(((9, 0.0, 0.0, DARK), (9, 0.006, 0.05, None), (8, 0.02, 0.1, None))):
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
            hair.lock(path, 0.062, shade, root=0.4, taper=0.62, rings=16)


# 結び目へ向かって引き上げた髪と、結んだ房
def pony(hair, knot, tail, edge):
    # 下地の縁は、生え際の束の下に隠れる高さ
    hair.cap(lambda az: edge(az) + 7 * smooth(abs(az), 45, 60), 0.05, -90)
    c, r = hair.head.center, hair.head.size
    goal = unit([(k - a) / b for k, a, b in zip(knot, c, r)])
    # 横と後ろの生え際から、1つおきに上へ重ねる
    for k, turn in enumerate((58, 82, 106, 130, 155, 180)):
        for az in {turn, -turn} if turn < 180 else {turn}:
            a, e = math.radians(az), math.radians(edge(az) - 1)
            start = [-math.cos(e) * math.sin(a), math.sin(e), -math.cos(e) * math.cos(a)]
            angle = math.acos(clamp(sum(p * q for p, q in zip(start, goal)), -1, 1))
            path = []
            for i in range(8):
                t = i / 7
                # 球の上を回り込む道
                way = unit(add([p * math.sin((1 - t) * angle) for p in start], goal, math.sin(t * angle)))
                lift = 0.05 * smooth(t, 0, 0.25) + 0.03 * math.sin(t * math.pi) + 0.035 * (k % 2)
                path.append([b + q * w * (1 + lift) for b, q, w in zip(c, r, way)])
            hair.lock(path, 0.075, SHINY if k % 2 else SHINY2, root=0.6, taper=0.6, thick=0.15, rings=14, shine=0.5)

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
    for count, far, width, tone in ((5, 0.45, 0.07, DARK), (6, 0.85, 0.07, SHINY), (3, 1.25, 0.05, SHINY2)):  # fmt: skip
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
            hair.lock(path, width, tone, rings=30, root=0.5, taper=0.55, chain=chain, out=out, shine=0.36)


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


# 毛束の画像。赤が明るさ(128で等倍)。筋は描かず、大きな影とつやだけ
def paint_locks(male):
    size, fine = TEXTURE, 3
    image = Image.new("L", (size * fine, size * fine), 128)
    draw = ImageDraw.Draw(image)
    column = size * fine // 4
    shadow, side, shine = (0.42, 0.68, 1.7) if male else (0.52, 0.76, 1.5)

    def shape(k, points, shade):
        draw.polygon([((k + x) * column, y * size * fine) for x, y in points], fill=round(shade * 128))

    shape(DARK, [(0, 0), (1, 0), (1, 1), (0, 1)], shadow)
    for k in (SHINY, SHINY2, PLAIN):
        # 片側の縁の影
        shape(k, [(1, 0.2), (0.84, 0.45), (0.7, 0.72), (0.62, 1), (1, 1)], side)
    # つや。隣の束とつながって、頭を一周する帯
    band = [(0, 0.43), (1, 0.43), (1, 0.53), (0.78, 0.55), (0.6, 0.62), (0.44, 0.55), (0.24, 0.6), (0, 0.54)]
    shape(SHINY, band, shine)
    shape(SHINY2, [(1 - x, y) for x, y in band], shine)
    image = image.resize((size, size), Image.Resampling.LANCZOS)
    empty = Image.new("L", image.size, 0)
    return Image.merge("RGBA", (image, empty, empty, Image.new("L", image.size, 255)))
