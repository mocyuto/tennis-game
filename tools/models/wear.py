"""体の表面から作る、Tシャツとノースリーブの形

肌を元の上着の大きさまで膨らませて、襟ぐり、袖口、裾を切る。
骨の割合を肌からそのまま引き継ぐので、動いても肌が突き抜けない。
"""

import math
from collections import Counter, namedtuple

from .maths import add, cross, minus, mix, smooth, unit

# 塗る画像の左が生地、右が差し色。縦は明るさ
PLAIN, ACCENT = 0.25, 0.75
DARK, LIGHT = 0.5, 1.1
# 服の縁より内側に残す肌の幅。裾は、めくれても隙間が見えないよう広め (m)
OVERLAP, HEM_OVERLAP = 0.004, 0.064
# 切り口から肌までの割合と、その明るさ
CLOSING = (0.4, 0.8), (0.45, 0.6), (1.2, 0.6)

# 肌から離す最小の距離と、元の上着までの距離の上限 (m)
THIN, REACH = 0.003, 0.06
# 裾と、その下のパンツやスカートとの隙間 (m)
HEM_ROOM = 0.02
# 胸の下の布が、体へ戻る傾き
HANG = 0.25
# ならす回数
TAUT = 12
# 胴の布と、影の向きをならす範囲 (m)
BLUR, SHADE_BLUR = 0.022, 0.014
# 曲げを緩める回数
SOFT = 3

# 前立ての下の端から、ボタンまでの高さ
BUTTONS = 0.02, 0.05, 0.08

# 襟ぐりは、正面と背中を通る斜めの面で切る。
# 袖ぐりは、肩の上で中央からarm、脇の下の高さpitへ向けてnarrowだけ内側。
# followは、裾が脚の動きに付いていく割合
Fit = namedtuple("Fit", "hem cuff neck tilt arm narrow shoulder pit follow")
BOY = Fit(hem=0.985, cuff=0.275, neck=1.478, tilt=0.55, arm=0.17, narrow=0.028, shoulder=1.43, pit=1.312, follow=0.5)
GIRL = Fit(hem=0.885, cuff=0.225, neck=1.328, tilt=0.5, arm=0.122, narrow=0.014, shoulder=1.3, pit=1.192, follow=0)


def dot(a, b):
    return sum(p * q for p, q in zip(a, b))


def paint(u, shade=1.0):
    return u, (shade - DARK) / (LIGHT - DARK)


# 同じ位置の頂点を見分ける印
def place(point):
    return tuple(round(c, 5) for c in point)


# 光線が三角形に当たるまでの距離
def hit(origin, ray, triangle):
    a, b, c = triangle
    ab, ac = minus(b, a), minus(c, a)
    side = cross(ray, ac)
    scale = dot(ab, side)
    if abs(scale) < 1e-12:
        return None
    from_a = minus(origin, a)
    u = dot(from_a, side) / scale
    turned = cross(from_a, ab)
    v = dot(ray, turned) / scale
    return dot(ac, turned) / scale if u >= 0 and v >= 0 and u + v <= 1 else None


class Cloth:
    """布の三角形。bareは真下の肌の位置、weightsは骨ごとの割合"""

    def __init__(self):
        self.points, self.bare, self.normals, self.uvs, self.weights = [], [], [], [], []
        self.faces = []

    def copy(self):
        other = Cloth()
        for key in ("points", "bare", "normals", "uvs", "weights", "faces"):
            setattr(other, key, list(getattr(self, key)))
        return other

    def put(self, point, bare, normal, uv, weights):
        self.points.append(list(point))
        self.bare.append(list(bare))
        self.normals.append(normal)
        self.uvs.append(uv)
        self.weights.append(weights)
        return len(self.points) - 1

    def repaint(self, i, uv):
        return self.put(self.points[i], self.bare[i], self.normals[i], uv, self.weights[i])

    def face_normals(self, faces):
        total = {}
        for face in faces:
            p, q, r = (self.points[i] for i in face)
            tilt = cross(minus(q, p), minus(r, p))
            for i in face:
                total[i] = add(total.get(i, (0, 0, 0)), tilt)
        return {i: unit(tilt) for i, tilt in total.items()}

    # 頂点ごとの値が0の線で切り、正の側と負の側に分ける
    def split(self, levels):
        cuts, sides = {}, ([], [])

        def cut(a, b):
            a, b = sorted((a, b))
            if (a, b) not in cuts:
                t = levels[a] / (levels[a] - levels[b])
                weights = {j: w * (1 - t) for j, w in self.weights[a].items()}
                for j, w in self.weights[b].items():
                    weights[j] = weights.get(j, 0) + w * t
                point, bare, normal, uv = (
                    mix(values[a], values[b], t) for values in (self.points, self.bare, self.normals, self.uvs)
                )
                cuts[a, b] = self.put(point, bare, unit(normal), uv, weights)
            return cuts[a, b]

        for face in self.faces:
            for side, sign in zip(sides, (1, -1)):
                corners = []
                for a, b in zip(face, face[1:] + face[:1]):
                    if levels[a] * sign >= 0:
                        corners.append(a)
                    if levels[a] * levels[b] < 0:
                        corners.append(cut(a, b))
                side += [(corners[0], *corners[k : k + 2]) for k in range(1, len(corners) - 1)]
        return sides

    # 境目で色が混ざらないよう、頂点を分けて塗った三角形
    def dyed(self, faces, uv):
        copies = {i: self.repaint(i, uv) for i in {i for face in faces for i in face}}
        return [tuple(copies[i] for i in face) for face in faces]

    # 三角形を、値が0の線で分ける
    def crease(self, levels):
        kept, rest = self.split(levels)
        self.faces = kept + rest

    # fieldが正の側だけを残す。戻り値は切り口の頂点
    def trim(self, field):
        old = len(self.points)
        self.faces = self.split([field(p) for p in self.points])[0]
        return range(old, len(self.points))

    # 切り口から幅widthの帯を、差し色で塗る
    def pipe(self, edge, width):
        edge = [self.points[i] for i in edge]
        used = {i for face in self.faces for i in face}
        far = [min(math.dist(p, q) for q in edge) - width if i in used else 1 for i, p in enumerate(self.points)]
        rest, band = self.split(far)
        self.faces = rest + self.dyed(band, paint(ACCENT))

    # 布の厚みが見えるよう、切り口から肌までをふさぐ
    def close(self):
        edges, rings, strips = {}, {}, []
        places = [place(p) for p in self.points]
        for a, b in (pair for face in self.faces for pair in zip(face, face[1:] + face[:1])):
            edges.setdefault(frozenset((places[a], places[b])), []).append((a, b))

        def ring(i, share, shade):
            if (i, share) not in rings:
                rings[i, share] = self.repaint(i, paint(self.uvs[i][0], shade))
                self.points[-1] = mix(self.points[i], self.bare[i], share)
            return rings[i, share]

        for a, b in [found[0] for found in edges.values() if len(found) == 1]:
            strip = [(a, b), *((ring(a, *step), ring(b, *step)) for step in CLOSING)]
            for (p, q), (r, s) in zip(strip, strip[1:]):
                strips += [(p, r, q), (q, r, s)]
        self.faces += strips
        inner = set(rings.values())
        for i, normal in self.face_normals(strips).items():
            if i in inner:
                self.normals[i] = normal

    # 正面の高さyの所に付ける、小さな丸いボタン
    def add_button(self, y, radius=0.0042):
        ray = (0, 0, 1)
        found = ((hit((0, y, -1), ray, [self.points[i] for i in face]), face) for face in self.faces)
        depth, face = min((d, face) for d, face in found if d)
        i, center = face[0], (0, y, depth - 1)
        normal = self.normals[i]
        across = unit(cross((0, 1, 0), normal))
        up = cross(normal, across)
        rim = []
        for k in range(10):
            turn = k / 10 * math.tau
            spoke = add([c * math.cos(turn) * radius for c in across], up, math.sin(turn) * radius)
            for rise, scale in ((0, 1.15), (0.0022, 1)):
                point = add(add(center, spoke, scale), normal, rise)
                rim.append(self.put(point, point, normal, paint(ACCENT), self.weights[i]))
        self.faces += [(rim[1], rim[2 * k + 1], rim[2 * k + 3]) for k in range(1, 9)]
        for k in range(10):
            a, b = 2 * k, 2 * (k + 1) % 20
            self.faces += [(rim[a], rim[b], rim[a + 1]), (rim[a + 1], rim[b], rim[b + 1])]


# 肌を元の上着まで膨らませた、切る前の布。legsは脚の骨、hipsは腰の骨
def drape(shape, male, legs, hips):
    fit = BOY if male else GIRL
    cloth, known = Cloth(), {}
    skin = shape.faces_of("SKIN")
    for t in (skin[i : i + 3] for i in range(0, len(skin), 3)):
        points = [shape.points[i] for i in t]
        if not all(abs(x) < fit.cuff + 0.09 and fit.hem - 0.06 < y < fit.neck + 0.06 for x, y, _ in points):
            continue
        face = []
        for i, point in zip(t, points):
            key = place(point)
            if key not in known:
                weights = {j: w for j, w in zip(shape.joints[i], shape.weights[i]) if w}
                for leg in legs:
                    moved = weights.get(leg, 0) * (1 - fit.follow)
                    if moved:
                        weights[leg] -= moved
                        weights[hips] = weights.get(hips, 0) + moved
                known[key] = cloth.put(point, point, (0, 1, 0), paint(PLAIN), weights)
            face.append(known[key])
        if len(set(face)) == 3:
            cloth.faces.append(tuple(face))

    near = [set() for _ in cloth.points]
    for face in cloth.faces:
        for i in face:
            near[i].update(face)

    def even(values, rounds):
        for _ in range(rounds):
            values = [[sum(axis) / len(ring) for axis in zip(*(values[i] for i in ring))] for ring in near]
        return values

    # 襟と、胸元からのぞくシャツを除いた元の上着と、上着の裾が重なる下
    tops, bottoms = shape.faces_of("Tops"), shape.faces_of("Bottoms")
    targets = []
    for faces, room in ((tops, 0), (bottoms, HEM_ROOM)):
        for t in (faces[i : i + 3] for i in range(0, len(faces), 3)):
            if faces is tops and all(0.32 < shape.uvs[i][0] < 0.68 and shape.uvs[i][1] < 0.365 for i in t):
                continue
            corners = [shape.points[i] for i in t]
            center = [sum(axis) / 3 for axis in zip(*corners)]
            targets.append((corners, center, REACH + max(math.dist(center, c) for c in corners), room))
    bare = cloth.bare
    outward = cloth.face_normals(cloth.faces)
    rays = [unit(n) for n in even([outward.get(i, (0, 1, 0)) for i in range(len(bare))], 3)]
    gaps = []
    for point, ray in zip(bare, rays):
        hits = ((hit(point, ray, corners), room) for corners, center, far, room in targets if math.dist(point, center) < far)
        gaps.append(max((d + room for d, room in hits if d and 0 < d < REACH), default=None))
    # 上着のない所は、周りに合わせたゆとり
    while None in gaps:
        rings = [[gaps[i] for i in ring if gaps[i] is not None] for ring in near]
        gaps = [sum(ring) / len(ring) if gap is None and ring else gap for gap, ring in zip(gaps, rings)]
    gaps = [max(THIN, gap) for gap in gaps]
    pairs = Counter(frozenset(pair) for face in cloth.faces for pair in zip(face, face[1:] + face[:1]))
    ends = {i for pair, count in pairs.items() if count == 1 for i in pair}
    # 元の上着より内側へ入らない範囲で、張った布のようにならす
    cloth.points = [add(p, n, gap) for p, n, gap in zip(bare, rays, gaps)]
    # 胸の下は、体に沿わせず下へ垂らす
    high = [p for p in cloth.points if p[2] < 0 and p[1] < fit.pit + 0.03]
    for i, (x, y, z) in enumerate(cloth.points):
        if rays[i][2] < -0.3 and y < fit.pit:
            hung = (q[2] + (q[1] - y) * HANG for q in high if abs(q[0] - x) < 0.015 and q[1] > y)
            cloth.points[i][2] = min(z, min(hung, default=z))
    for _ in range(TAUT):
        cloth.points = [
            # 縮まないよう、布の端は固定
            cloth.points[i] if i in ends else add(p, n, max(0, gap * 0.9 - dot(minus(p, q), n)))
            for i, (p, q, n, gap) in enumerate(zip(even(cloth.points, 1), bare, rays, gaps))
        ]

    # 体の細かな凹凸を拾わないよう、面積で重みを付けてならす
    def blur(values, width):
        sizes = [0] * len(cloth.points)
        for face in cloth.faces:
            p, q, r = (cloth.points[i] for i in face)
            for i in face:
                sizes[i] += math.hypot(*cross(minus(q, p), minus(r, p)))
        result = []
        for p in cloth.points:
            around = ((math.dist(p, q), size, v) for q, size, v in zip(cloth.points, sizes, values))
            parts = [(size * math.exp(-((far / width) ** 2)), v) for far, size, v in around if far < 2.5 * width]
            total = sum(share for share, _ in parts) or 1
            result.append([sum(share * v[k] for share, v in parts) / total for k in range(3)])
        return result

    cloth.points = [
        mix(p, q, 1 - smooth(abs(p[0]), fit.arm - 0.05, fit.arm))
        for p, q in zip(cloth.points, blur(cloth.points, BLUR))
    ]

    # 肩と脇で、布が折れ重ならないように曲げを緩める
    bones = sorted({j for weights in cloth.weights for j in weights})
    shares = even([[weights.get(j, 0) for j in bones] for weights in cloth.weights], SOFT)
    cloth.weights = [{j: w for j, w in zip(bones, row) if w > 0.004} for row in shares]
    outward = cloth.face_normals(cloth.faces)
    outward = [outward.get(i, (0, 1, 0)) for i in range(len(bare))]
    cloth.normals = [unit(n) for n in blur(outward, SHADE_BLUR)]
    return cloth


# 襟ぐりからの深さ。首の側が負
def below_neck(fit):
    return lambda p: fit.neck + fit.tilt * p[2] - p[1]


# 袖口からの深さ。手の側が負
def inside_cuff(fit):
    return lambda p: fit.cuff - abs(p[0])


# 袖ぐりからの深さ。腕の側が負
def inside_arm(fit):
    def depth(p):
        inner = fit.narrow * smooth(-p[1], -fit.shoulder, -fit.pit)
        return fit.arm - inner + 2.5 * max(0, fit.pit - p[1]) - abs(p[0])

    return depth


def openings(name, male):
    fit = BOY if male else GIRL
    return below_neck(fit), (inside_cuff if name == "WearTee" else inside_arm)(fit)


# 名前の服を切り出す
def cut_wear(base, name, male):
    fit = BOY if male else GIRL
    cloth = base.copy()
    neck, arm = openings(name, male)
    cloth.trim(lambda p: p[1] - fit.hem)
    if has_collar(name, male):
        # 襟の下に収まるよう、うなじは低めに切る
        cloth.trim(lambda p: neck(p) - 0.01 * smooth(p[2], 0, 0.02))
        add_placket(cloth, fit)
    else:
        cloth.pipe(cloth.trim(neck), 0.014)
    cloth.pipe(cloth.trim(arm), 0.012)
    cloth.close()
    if has_collar(name, male):
        for y in BUTTONS:
            cloth.add_button(placket_end(fit) + y)
    return cloth


# 女の子のノースリーブだけ、元の上着の襟を付ける
def has_collar(name, male):
    return name == "WearSleeveless" and not male


# 前立ての下の端の高さ
def placket_end(fit):
    return fit.pit - 0.03


# 襟の下の前立て
def add_placket(cloth, fit):
    low = placket_end(fit)
    cloth.crease([p[1] - low if p[2] < 0 else 1 for p in cloth.points])
    # 縁の線の分だけ、内側を塗り直す
    for half, shade in ((0.0125, 0.75), (0.0112, 1)):
        cloth.crease([abs(p[0]) - half if p[2] < 0 else 1 for p in cloth.points])

        def inside(face):
            corners = [cloth.points[i] for i in face]
            return all(abs(x) < half + 1e-6 and y > low - 1e-6 and z < 0 for x, y, z in corners)

        strip = [face for face in cloth.faces if inside(face)]
        cloth.faces = [face for face in cloth.faces if not inside(face)] + cloth.dyed(strip, paint(PLAIN, shade))


# 名前の服で隠れる肌の深さ。1つでも負なら、外に出る
def hiding(name, male):
    hem = (BOY if male else GIRL).hem + HEM_OVERLAP
    edges = [lambda p, depth=depth: depth(p) - OVERLAP for depth in openings(name, male)]
    return [*edges, lambda p: p[1] - hem]


# 肌の頂点ごとの、真上の布の位置
def above(base, shape, triangles):
    known = {place(bare): point for bare, point in zip(base.bare, base.points)}
    return {i: known.get(place(shape.points[i]), shape.points[i]) for t in triangles for i in t}


# 服の縁で切り、外に出る肌だけを残す
def cut_skin(shape, triangles, over, name, male):
    skin, index = Cloth(), {}
    for t in triangles:
        for i in t:
            if i not in index:
                weights = {j: w for j, w in zip(shape.joints[i], shape.weights[i]) if w}
                # 縁の内側かどうかは、真上の布の位置で決める
                index[i] = skin.put(shape.points[i], over[i], shape.normals[i], shape.uvs[i], weights)
        skin.faces.append(tuple(index[i] for i in t))
    bare = []
    for depth in hiding(name, male):
        skin.faces, outside = skin.split([depth(p) for p in skin.bare])
        bare += outside
    skin.faces = bare
    return skin
