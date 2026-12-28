"""元の顔の形を、見本の絵の輪郭に合わせる。目と口の穴は塞ぎ、描いた絵を載せる面を作る"""

import math
from collections import defaultdict
from typing import NamedTuple

from .drawing import BOTTOM, CELL, COLUMNS, HALF, ROWS, TOP, jaw_drop
from .maths import add, cross, curve, lerp, minus, mix, smooth, table, unit


class Fit(NamedTuple):
    # 元の目と顎先の高さ、口の高さ (m)
    eye: float
    chin: float
    mouth: float
    # 頭の中心の奥行き
    depth: float
    # 直した後の目の高さと、見本の絵の1 mあたりの画素
    drawn_eye: float
    scale: float
    # 顎先を下げる量。roundsで角をならすと、その分は縮む
    longer: float
    # 目から顎先までの割合ごとの、横幅に掛ける割合
    narrow: list
    # 笑って口を開けたときに顎が下がる、見本の絵の画素
    drop: float
    # 顎の角をならす回数と、耳の下から顎先までの線を下へふくらませる量 (m)
    rounds: int
    jaw: float
    # 影を決める丸みの、横の半径 (m)。大きいほど頬の影が狭い
    wide: float
    # 法線をその丸みに寄せる割合と、寄せない下向きの面の範囲
    even: tuple


BOY = Fit(
    eye=1.6, chin=1.4962, mouth=1.5359, depth=0, drawn_eye=1.603, scale=2080, longer=0.0067,
    narrow=[(0, 0.88), (0.22, 0.88), (0.41, 0.893), (0.62, 0.925), (0.73, 0.95), (0.83, 0.98), (0.92, 1.08), (1, 1.1)],
    drop=22, rounds=0, jaw=0, wide=0.085, even=(0.8, 0.55, 0.85),
)  # fmt: skip
GIRL = Fit(
    eye=1.4455, chin=1.3544, mouth=1.387, depth=0.019, drawn_eye=1.4485, scale=1900, longer=0.0105,
    narrow=[(0, 0.905), (0.41, 0.9), (0.52, 0.89), (0.62, 0.895), (0.73, 0.915), (0.83, 0.94), (0.91, 0.97), (1, 1)],
    drop=14, rounds=8, jaw=0.004, wide=0.105, even=(0.97, 0.85, 1),
)  # fmt: skip


# 頭と首の点を、見本の絵の比率へ動かす。顔と体の両方に使い、つなぎ目を保つ
def reshape(fit, point):
    x, y, z = point
    down = (fit.eye - y) / (fit.eye - fit.chin)
    front = 1 - smooth(z - fit.depth, -0.075, -0.045)
    # 斜めから見ても奥の目が潰れないよう、目尻の周りを前へ出す
    side = smooth(abs(x), 0.02, 0.062) * (1 - smooth(abs(x), 0.072, 0.092))
    z -= 0.012 * side * front * (1 - smooth(abs(y - fit.eye + 0.006), 0.012, 0.05))
    # 首は元の太さのまま
    back = lerp(fit.narrow[0][1], 1, smooth(down, 0.35, 0.9))
    # 横へ張り出した耳を寝かせる
    ear = abs(x) - 0.09
    if ear > 0 and -0.3 < down < 1:
        x = math.copysign(0.09 + ear * 0.55, x)
    x *= lerp(back, table(fit.narrow, down), front)
    if down > 0:
        y -= fit.longer * min(down, 1.1) * front
        behind = smooth(z - fit.depth, -0.085, -0.055) * (1 - smooth(z - fit.depth, -0.04, 0))
        y -= fit.jaw * behind * smooth(down, 0.45, 0.75) * (1 - smooth(down, 1, 1.4))
    return [x, y, z]


# 位置が同じ頂点をまとめた、滑らかにするための網
class Net:
    def __init__(self, shape, faces):
        self.shape = shape
        self.members = defaultdict(list)
        self.name = {}
        for i in set(faces):
            key = tuple(round(c, 5) for c in shape.points[i])
            self.members[key].append(i)
            self.name[i] = key
        self.at = {key: list(shape.points[ids[0]]) for key, ids in self.members.items()}
        self.triangles = [[self.name[i] for i in faces[k : k + 3]] for k in range(0, len(faces), 3)]
        self.rims = self.find_rims()

    # 穴と外側の縁。頂点を順に並べた輪
    def find_rims(self):
        edges = {}
        for t in self.triangles:
            for a, b in zip(t, t[1:] + t[:1]):
                if a != b:
                    edges[a, b] = True
        after = {a: b for a, b in edges if (b, a) not in edges}
        rims = []
        while after:
            start, at = after.popitem()
            rim = [start]
            while at != start:
                rim.append(at)
                at = after.pop(at)
            rims.append(rim)
        return rims

    def extend(self, like, point):
        shape = self.shape
        source = self.members[like][0]
        index = len(shape.points)
        shape.points.append(list(point))
        shape.uvs.append((0.5, 0.5))
        for values in (shape.normals, shape.joints, shape.weights):
            values.append(values[source])
        key = ("new", index)
        self.members[key], self.at[key], self.name[index] = [index], list(point), key
        return key

    def connect(self, faces, *triangles):
        for t in triangles:
            self.triangles.append(list(t))
            faces.extend(self.members[key][0] for key in t)

    # 中心へ縮む輪で穴を塞ぐ
    def close(self, faces, rim, rings=4):
        middle = [sum(axis) / len(rim) for axis in zip(*(self.at[key] for key in rim))]
        count, outer = len(rim), rim
        for k in range(1, rings):
            inner = [self.extend(key, mix(self.at[key], middle, k / rings)) for key in rim]
            for i in range(count):
                j = (i + 1) % count
                self.connect(faces, (outer[j], outer[i], inner[i]), (outer[j], inner[i], inner[j]))
            outer = inner
        tip = self.extend(rim[0], middle)
        self.connect(faces, *((outer[(i + 1) % count], outer[i], tip) for i in range(count)))

    # 上下の縁を縫い合わせる
    def zip(self, faces, rim):
        start = min(range(len(rim)), key=lambda i: self.at[rim[i]][0])
        rim = rim[start:] + rim[:start]
        left, right = 1, len(rim) - 1
        self.connect(faces, (rim[left], rim[0], rim[right]))
        while left + 1 < right:
            self.connect(faces, (rim[left + 1], rim[left], rim[right]))
            left += 1
            if left + 1 < right:
                self.connect(faces, (rim[left], rim[right], rim[right - 1]))
                right -= 1

    # amount(点)の割合で、隣の頂点の平均へ寄せる
    def relax(self, amount, times):
        near = defaultdict(set)
        for t in self.triangles:
            for a in t:
                near[a].update(b for b in t if b != a)
        fixed = {key for rim in self.rims if len(rim) > 34 for key in rim}
        moving = {key: a for key, p in self.at.items() if key not in fixed and (a := amount(p)) > 0}
        for _ in range(times):
            for key, a in moving.items():
                others = [self.at[b] for b in near[key]]
                self.at[key] = mix(self.at[key], [sum(axis) / len(others) for axis in zip(*others)], a)

    # 動かした位置と、なめらかにつながる法線を元の頂点へ戻す。soften(点, 法線)で法線をならす
    def apply(self, soften):
        shape = self.shape
        normals = defaultdict(lambda: [0.0, 0.0, 0.0])
        for a, b, c in self.triangles:
            face = cross(minus(self.at[b], self.at[a]), minus(self.at[c], self.at[a]))
            for key in (a, b, c):
                normals[key] = add(normals[key], face)
        outside = {key for rim in self.rims if len(rim) > 34 for key in rim}
        for key, ids in self.members.items():
            for i in ids:
                shape.points[i] = list(self.at[key])
                if key not in outside:
                    shape.normals[i] = soften(self.at[key], unit(normals[key]))


# 絵を載せる面。正面から見た位置を、そのまま画像の位置にする
def add_drawing(shape, faces, fit):
    copies, result = {}, []

    def spot(point):
        # 顔は-zを向くので、見て右が-x
        x, y = -point[0] * fit.scale, (fit.drawn_eye - point[1]) * fit.scale
        return (x + HALF) / (HALF * 2), (y - TOP) / (BOTTOM - TOP)

    def copy(i):
        if i not in copies:
            copies[i] = len(shape.points)
            u, v = spot(shape.points[i])
            shape.points.append(add(shape.points[i], shape.normals[i], 0.0004))
            shape.uvs.append((u / COLUMNS, v / ROWS))
            for values in (shape.normals, shape.joints, shape.weights):
                values.append(values[i])
        return copies[i]

    margin = 2 / CELL
    for k in range(0, len(faces), 3):
        t = faces[k : k + 3]
        inside = all(margin < c < 1 - margin for i in t for c in spot(shape.points[i]))
        a, b, c = (shape.points[i] for i in t)
        if inside and cross(minus(b, a), minus(c, a))[2] < 0 and max(p[2] for p in (a, b, c)) < fit.depth - 0.02:
            result += [copy(i) for i in t]
    return result


def shape_face(shape, male):
    fit = BOY if male else GIRL
    faces = shape.faces_of("SKIN")
    net = Net(shape, faces)
    for rim in list(net.rims):
        if len(rim) == 24:
            net.close(faces, rim)
        elif len(rim) == 32:
            net.zip(faces, rim)

    # 目のくぼみを浅くし、唇の溝をならす
    def eyes(p):
        far = math.hypot((abs(p[0]) - 0.0455) / 0.033, (p[1] - fit.eye) / 0.027)
        return 1 - smooth(far, 0.7, 1) if p[2] < fit.depth - 0.03 else 0

    def lips(p):
        far = math.hypot(p[0] / 0.04, (p[1] - fit.mouth) / 0.013)
        return 0.6 * (1 - smooth(far, 0.6, 1)) if p[2] < fit.depth - 0.03 else 0

    net.relax(eyes, 160)
    net.relax(lips, 12)
    for key, point in net.at.items():
        net.at[key] = reshape(fit, point)

    # 頬の下から顎先まで
    def jaw(p):
        down = (fit.drawn_eye - p[1]) / (fit.drawn_eye - fit.chin + fit.longer)
        return 0.5 * smooth(down, 0.62, 0.85) * (1 - smooth(p[2] - fit.depth, -0.05, -0.02))

    net.relax(jaw, fit.rounds)

    # 影がまだらにならないよう、顔の前側の法線を縦長の丸みに寄せる
    def soften(point, normal):
        x, y, z = point
        front = 1 - smooth(z - fit.depth, -0.075, -0.03)
        most, start, end = fit.even
        amount = most * front * (1 - smooth(abs(x), 0.078, 0.09)) * (1 - smooth(-normal[1], start, end))
        round_way = unit([x / fit.wide**2, (y - fit.drawn_eye) / 0.2**2, (z - fit.depth) / 0.11**2])
        return unit(mix(normal, round_way, amount))

    net.apply(soften)
    shape.faces = {"SKIN": faces, "Ink": add_drawing(shape, faces, fit)}
    shape.faces["Brow"] = list(shape.faces["Ink"])


# 笑ったときの、頂点ごとの顎の動き
def jaw_target(shape, male):
    fit = BOY if male else GIRL
    moves = []
    for _, y, z in shape.points:
        front = 1 - smooth(z - fit.depth, -0.07, -0.02)
        down = jaw_drop((fit.drawn_eye - y) * fit.scale, fit.drop) / fit.scale * front
        moves.append((0.0, -down, down * 0.25))
    return moves


# 平らな肌の色と、耳の影。uvは元の画像の置き方のまま
def paint_ears(image, draw, shade):
    size = image.width
    for flip in (False, True):
        place = lambda points: [((1 - x if flip else x) * size, y * size) for x, y in curve([*points, points[0]])]
        draw.polygon(place([(0.045, 0.06), (0.06, 0.042), (0.09, 0.044), (0.118, 0.062), (0.112, 0.092), (0.09, 0.104), (0.062, 0.088)]), fill=shade)  # fmt: skip
        draw.polygon(place([(0.125, 0.035), (0.15, 0.026), (0.182, 0.028), (0.178, 0.05), (0.152, 0.062), (0.13, 0.05)]), fill=shade)  # fmt: skip
