"""VRoid Studioのサンプルモデル(CC0)から、ゲーム用の軽いVRMを作る。

使い方: python3 tools/build_models.py <元のVRMのフォルダー> src/render/models
元のVRM: Base_Male、Base_Female、HairSample_Male、HairSample_Female
入手元: https://opengameart.org/content/vroid-studio-cc0-models
Pillowが必要。

色を塗る画像の約束。塗る側は src/render/paint.ts
- 服、靴、靴下、髪、眉: 赤が明るさ(128で等倍)、緑が差し色の割合
- 肌: 青が赤より強い点は布。緑が0で白、255で下の色
"""

import io
import json
import math
import random
import struct
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image

EXPRESSIONS = ("blink", "joy", "sorrow", "angry")
COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
FORMATS = {5120: "b", 5121: "B", 5123: "H", 5125: "I", 5126: "f"}

# HairSample_Femaleの髪の束の番号。0番から5番の猫耳と、22番から49番の分け目は使わない
FRINGE, TAILS, SCALP = range(6, 22), range(50, 66), range(66, 108)
# 頭を覆う楕円の中心と半径
SKULL, SKULL_SIZE = (0, 1.533, 0.012), (0.104, 0.113, 0.12)


def clamp(value, low, high):
    return min(high, max(low, value))


def smooth(value, start, end):
    t = clamp((value - start) / (end - start), 0, 1)
    return t * t * (3 - 2 * t)


def unit(v):
    length = math.hypot(*v) or 1
    return [c / length for c in v]


def cross(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


class Source:
    def __init__(self, path):
        data = path.read_bytes()
        length = struct.unpack("<I", data[12:16])[0]
        self.json = json.loads(data[20 : 20 + length])
        self.binary = data[28 + length :]
        self.vrm = self.json["extensions"]["VRM"]

    def view(self, index):
        view = self.json["bufferViews"][index]
        start = view.get("byteOffset", 0)
        return self.binary[start : start + view["byteLength"]]

    def read(self, index):
        accessor = self.json["accessors"][index]
        size = COMPONENTS[accessor["type"]]
        data = self.view(accessor["bufferView"])
        layout = "<%d%s" % (accessor["count"] * size, FORMATS[accessor["componentType"]])
        flat = struct.unpack_from(layout, data, accessor.get("byteOffset", 0))
        return flat if size == 1 else [flat[i : i + size] for i in range(0, len(flat), size)]

    def image(self, texture):
        image = self.json["images"][self.json["textures"][texture]["source"]]
        return Image.open(io.BytesIO(self.view(image["bufferView"]))).convert("RGBA")

    def mesh(self, prefix):
        return next(m for m in self.json["meshes"] if m["name"].startswith(prefix))

    def node(self, name):
        return next(i for i, n in enumerate(self.json["nodes"]) if n["name"] == name)


class Shape:
    """材質ごとの三角形と頂点"""

    def __init__(self, source, prefix, keep=None):
        mesh = source.mesh(prefix)
        attributes = mesh["primitives"][0]["attributes"]
        self.points = [list(p) for p in source.read(attributes["POSITION"])]
        self.normals = source.read(attributes["NORMAL"])
        self.uvs = source.read(attributes["TEXCOORD_0"])
        self.joints = source.read(attributes["JOINTS_0"])
        self.weights = source.read(attributes["WEIGHTS_0"])
        self.targets = mesh["primitives"][0].get("targets", [])
        self.faces = {}
        for i in keep or range(len(mesh["primitives"])):
            primitive = mesh["primitives"][i]
            name = source.json["materials"][primitive["material"]]["name"]
            self.faces.setdefault(name, []).extend(source.read(primitive["indices"]))

    def faces_of(self, key):
        return next(faces for name, faces in self.faces.items() if key in name)

    def drop(self, key):
        self.faces = {name: faces for name, faces in self.faces.items() if key not in name}

    # 輪を並べた筒を足す。uvsは輪ごとの画像の位置
    def add_tube(self, faces, rings, uvs, joint):
        columns, first = len(rings[0]), len(self.points)
        points = [p for ring in rings for p in ring]
        triangles = []
        for i in range(len(rings) - 1):
            for j in range(columns):
                a, b = i * columns + j, i * columns + (j + 1) % columns
                triangles += [(a, a + columns, b), (b, a + columns, b + columns)]
        normals = [[0.0, 0.0, 0.0] for _ in points]
        for t in triangles:
            p, q, r = (points[i] for i in t)
            face = cross([a - b for a, b in zip(q, p)], [a - b for a, b in zip(r, p)])
            for i in t:
                normals[i] = [n + c for n, c in zip(normals[i], face)]
        self.points += [list(p) for p in points]
        self.normals += [unit(n) for n in normals]
        self.uvs += [uv for ring in uvs for uv in ring]
        self.joints += [(joint, 0, 0, 0)] * len(points)
        self.weights += [(1.0, 0.0, 0.0, 0.0)] * len(points)
        faces.extend(first + i for t in triangles for i in t)

    # 使う頂点だけを残し、残した頂点の元の番号を返す
    def compact(self):
        used = sorted({i for faces in self.faces.values() for i in faces})
        index = {old: new for new, old in enumerate(used)}
        self.faces = {name: [index[i] for i in faces] for name, faces in self.faces.items()}
        for key in ("points", "normals", "uvs", "joints", "weights"):
            values = getattr(self, key)
            setattr(self, key, [values[i] for i in used])
        return used


# 腰から膝上をゆったりさせ、膝から下を切った短パン
def shape_shorts(shape):
    faces = shape.faces_of("Bottoms")
    for i in set(faces):
        x, y, z = shape.points[i]
        loose = clamp((0.86 - y) / 0.3, 0, 1)
        dx = x - math.copysign(0.085, x)
        radius = math.hypot(dx, z) or 1
        shape.points[i] = [x + dx / radius * 0.024 * loose, y, z + z / radius * 0.03 * loose]
    triangles = [faces[i : i + 3] for i in range(0, len(faces), 3)]
    faces[:] = [i for t in triangles if min(shape.uvs[i][1] for i in t) < 0.475 for i in t]


# 丈を伸ばし、裾を前後に広げたスカート
def shape_skirt(shape):
    used = set(shape.faces_of("Bottoms"))
    top = max(shape.points[i][1] for i in used)
    low = min(shape.points[i][1] for i in used)
    for i in used:
        x, y, z = shape.points[i]
        down = (top - y) / (top - low)
        flare = max(0, (down - 0.35) / 0.65)
        shape.points[i] = [x * (1 + 0.05 * flare), y - 0.055 * down, z * (1 + 0.2 * flare)]


# 足から画像のvがtopの高さまで、肌を少し膨らませた靴下を重ねる
def shape_socks(shape, top):
    faces = shape.faces_of("SKIN")
    kept, socks, copies = [], [], {}

    def height(i):
        u, v = shape.uvs[i]
        if u < 0.24 or u > 0.76:
            return v
        # 足の画像は脚と別の場所
        return 0.99 if shape.points[i][1] < 0.2 else 0

    def copy(i):
        if i not in copies:
            copies[i] = len(shape.points)
            # 靴からはみ出さないよう、靴の中は細く
            thick = -0.01 + 0.013 * smooth(shape.points[i][1], 0.09, 0.15)
            shape.points.append([c + n * thick for c, n in zip(shape.points[i], shape.normals[i])])
            shape.uvs.append((0.5, height(i)))
            for values in (shape.normals, shape.joints, shape.weights):
                values.append(values[i])
        return copies[i]

    for t in (faces[i : i + 3] for i in range(0, len(faces), 3)):
        heights = [height(i) for i in t]
        if max(heights) > top:
            socks += [copy(i) for i in t]
        if min(heights) < top + 0.03:
            kept += t
    faces[:] = kept
    shape.faces["Socks"] = socks


# 腕を上げると肩から突き抜ける、袖の中の肌を外す
def hide_shoulders(shape):
    cuff, collar, _ = map(max, zip(*(shape.points[i] for i in set(shape.faces_of("Tops")))))
    faces = shape.faces_of("SKIN")
    hidden = {
        i
        for i, (x, y, _) in ((i, shape.points[i]) for i in set(faces))
        if 0.085 < abs(x) < cuff - 0.06 and 1 < y < collar
    }
    triangles = [faces[i : i + 3] for i in range(0, len(faces), 3)]
    faces[:] = [i for t in triangles if not hidden.issuperset(t) for i in t]


# 腰を曲げるとスカートから突き抜ける、腰まわりの肌を外す
def hide_hips(shape):
    faces = shape.faces_of("SKIN")
    hidden = {i for i in set(faces) if 0.81 < shape.points[i][1] < 1.02}
    triangles = [faces[i : i + 3] for i in range(0, len(faces), 3)]
    faces[:] = [i for t in triangles if not hidden.issuperset(t) for i in t]


# 革靴を同じ大きさのスニーカーに差し替え。uは0がかかと、1がつま先
def shape_sneakers(shape, foot_joints):
    faces = shape.faces_of("Shoes")
    right = [shape.points[i] for i in set(faces) if shape.points[i][0] > 0]
    low, high = ([edge(axis) for axis in zip(*right)] for edge in (min, max))
    middle = [(a + b) / 2 for a, b in zip(low, high)]
    length, width = (high[2] - low[2]) * 1.03, (high[0] - low[0]) * 0.52
    faces.clear()

    def power(value, exponent):
        return math.copysign(abs(value) ** exponent, value)

    def wide(u):
        end = math.sqrt(max(0, 1 - (abs(u - 0.5) / 0.5) ** 6))
        return width * (0.78 + 0.22 * smooth(u, 0.25, 0.68)) * (end + 0.001)

    def tall(u):
        toe = max(0.01, 1 - max(0, (u - 0.8) / 0.2) ** 2.6)
        return (0.098 - 0.05 * smooth(u, 0.3, 0.72)) * toe * (0.86 + 0.14 * smooth(u, 0, 0.1))

    def upper(u, angle, scale=1.0):
        up = max(0, math.sin(angle))
        across = wide(u) * (1 - 0.34 * up * (1 - smooth(u, 0.45, 0.9)))
        x = power(math.cos(angle), 0.75) * across * 0.95 * scale
        return x, 0.018 + power(up, 0.8) * tall(u) * scale, length * (0.5 - u)

    def sole(u, angle):
        x = power(math.cos(angle), 0.6) * wide(u) * 1.05
        y = 0.013 + power(math.sin(angle), 0.5) * 0.013 + 0.006 * smooth(u, 0.75, 1)
        return x, y, length * (0.5 - u) * 1.02

    def stripe(shift):
        return lambda u, a: upper(u + shift - 0.12 * max(0, math.sin(a)), a, 1.02)

    def add(surface, start, end, rows, accent, side, joint):
        rings = []
        for i in range(rows + 1):
            ring = [surface(start + (end - start) * i / rows, j / 20 * math.tau) for j in range(20)]
            rings.append([(side * middle[0] + x, low[1] + y, middle[2] + z) for x, y, z in ring])
        shape.add_tube(faces, rings, [[(0.75 if accent else 0.25, 0.5)] * 20] * len(rings), joint)

    for side, joint in zip((1, -1), foot_joints):
        add(sole, 0, 1, 24, False, side, joint)
        add(upper, 0, 1, 24, False, side, joint)
        add(lambda u, a: upper(u, a, 1.03), 0.02, 0.13, 4, True, side, joint)
        for shift in (0, 0.075):
            add(stripe(shift), 0.47, 0.505, 1, True, side, joint)


# 先の細い髪の束。outは束の外側の向き、widthは根元から先までの幅の半分
def add_strand(shape, path, out, width, u, joint):
    rings, uvs = [], []
    last = len(path) - 1
    for i, (point, normal) in enumerate(zip(path, out)):
        along = [a - b for a, b in zip(path[min(i + 1, last)], path[max(i - 1, 0)])]
        side = unit(cross(normal, along))
        normal = unit(cross(along, side))
        half = width(i / last)
        thick = min(0.007, half * 0.5)
        ring = [(s / 3, thick * (1 - (s / 3) ** 2)) for s in range(-3, 4)]
        ring += [(s / 3, -thick * 0.5) for s in (2, 0, -2)]
        # 頭の丸みに沿わせた断面
        rings.append(
            [
                [p + a * s * half + n * (h - (s * half) ** 2 / 0.22) for p, a, n in zip(point, side, normal)]
                for s, h in ring
            ]
        )
        uvs.append([(u + s * 0.1, 0.02 + 0.93 * i / last) for s, _ in ring])
    shape.add_tube(next(iter(shape.faces.values())), rings, uvs, joint)


def on_skull(direction, scale):
    return [c + r * d * scale for c, r, d in zip(SKULL, SKULL_SIZE, direction)]


# つむじから下り、毛先が内に巻くショート
def shape_bob(shape, head):
    dice = random.Random(3)
    # 前髪の根元を、つむじの高さへ
    for point in shape.points:
        lift = smooth(point[1], 1.57, 1.645)
        point[1] += 0.013 * lift
        point[2] += 0.012 * lift
    # つむじからの角度ごとの、頭の中心からの距離と高さ
    profile = [
        (0.0, 1.659), (0.042, 1.653), (0.078, 1.631), (0.103, 1.59), (0.114, 1.54),
        (0.116, 1.49), (0.11, 1.445), (0.094, 1.41), (0.076, 1.396),
    ]  # fmt: skip

    def at(t):
        t = clamp(t, 0, 1) * (len(profile) - 1)
        i = min(int(t), len(profile) - 2)
        a, b, c, d = (profile[clamp(k, 0, len(profile) - 1)] for k in range(i - 1, i + 3))
        t -= i
        return [
            0.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - s) * t**2 + (3 * q - p - 3 * r + s) * t**3)
            for p, q, r, s in zip(a, b, c, d)
        ]

    def width(t):
        return 0.03 * (0.3 + 0.7 * smooth(t, 0, 0.45)) * (1 - 0.96 * smooth(t, 0.74, 1))

    for layer, count in ((0.95, 15), (1.0, 14), (1.045, 11)):
        for k in range(count):
            angle = math.radians(-112 + 224 * (k + 0.5) / count + dice.uniform(-3, 3))
            reach = 1 - (0.12 if layer > 1 else 0) - dice.uniform(0, 0.05)
            path, out = [], []
            for i in range(19):
                radius, y = at(i / 18 * reach)
                turn = angle + 0.06 * math.sin(i / 18 * math.pi) * (1 if k % 2 else -1)
                x, z = math.sin(turn), math.cos(turn)
                front = -0.022 * (1 - smooth(radius, 0, 0.1))
                path.append([x * radius * layer, y + (layer - 1) * 0.05, z * radius * layer * 1.1 + 0.004 + front])
                out.append(unit([x, (y - 1.51) * 5, z]))
            add_strand(shape, path, out, width, dice.random(), head)


# 後ろの高い位置で1つに結んだ髪。戻り値は房の根元の骨の番号と、位置を動かす関数
def shape_pony(shape, tails, head):
    dice = random.Random(5)
    knot = unit([0, 0.7, 0.72])

    def move(point, side):
        x, y, z = point
        # 左右の房を後ろへ回して下へ伸ばし、結び目の近くを細く絞る
        spread = 0.35 + 0.8 * smooth(side * x, 0.075, 0.13)
        return [side * (0.035 - z) * spread, 1.622 + (y - 1.6) * 1.2, side * x + 0.035]

    chains = {1: set(), -1: set()}
    for i in tails:
        side = 1 if shape.points[i][0] > 0 else -1
        shape.points[i] = move(shape.points[i], side)
        x, y, z = shape.normals[i]
        shape.normals[i] = (-side * z, y, side * x)
        chains[side] |= {j for j, w in zip(shape.joints[i], shape.weights[i]) if w and j != head}
    left, right = sorted(chains[-1]), sorted(chains[1])
    same = dict(zip(right, left))
    for i in tails:
        shape.joints[i] = tuple(same.get(j, j) for j in shape.joints[i])

    def width(t):
        return 0.026 * (0.55 + 0.45 * smooth(t, 0, 0.3)) * (1 - 0.72 * smooth(t, 0.35, 1))

    roots = [unit([math.sin(a), math.cos(a), -0.3]) for a in (math.radians(-78 + 12 * k) for k in range(14))]
    for low, count in ((-0.75, 11), (-0.3, 8), (0.05, 6)):
        for k in range(count):
            turn = math.radians(-80 + 160 * k / (count - 1))
            roots.append(unit([math.sin(turn), low, math.cos(turn)]))
    for layer in (1.0, 1.03):
        for root in roots:
            root = unit([c + dice.uniform(-0.05, 0.05) for c in root])
            path, out = [], []
            angle = math.acos(clamp(sum(a * b for a, b in zip(root, knot)), -1, 1))
            for i in range(15):
                t = i / 14
                a, b = math.sin((1 - t) * angle), math.sin(t * angle)
                direction = unit([a * p + b * q for p, q in zip(root, knot)])
                path.append(on_skull(direction, layer + 0.03 * math.sin(t * math.pi)))
                out.append(unit([d / r for d, r in zip(direction, SKULL_SIZE)]))
            add_strand(shape, path, out, width, dice.random(), head)
    return left[0], lambda point: move(point, -1)


def recolor(image, paint):
    width, height = image.size
    pixels = list(struct.iter_unpack("4B", image.tobytes()))
    result = bytearray()
    for i, (r, g, b, a) in enumerate(pixels):
        light = 0.3 * r + 0.59 * g + 0.11 * b
        u, v = (i % width) / width, (i // width) / height
        result += bytes(paint(u, v, (r, g, b, a), light, pixels))
    return Image.frombytes("RGBA", image.size, bytes(result))


def code(shade, accent=False, alpha=255):
    return round(clamp(shade, 0, 1.99) * 128), 255 if accent else 0, 0, alpha


# 制服のシャツとベストを、襟と袖口に線の入ったウェアへ
def paint_top(u, v, pixel, light, _pixels):
    edge = min(u, 1 - u)
    alpha = pixel[3]
    if v < 0.365 and not (0.42 < u < 0.58 and v > 0.2):
        collar = 0.32 < u < 0.68
        cuff = not collar and 0.168 < edge < 0.192
        return code(clamp(0.74 + 0.28 * light / 245, 0.74, 1), collar or cuff, alpha)
    if light > 88 and 0.41 < u < 0.59 and v < 0.54:
        return code(clamp(0.74 + 0.28 * light / 245, 0.74, 1), False, alpha)
    below = v - (0.535 - abs(u - 0.5) * 2.05)
    neck = abs(u - 0.5) < 0.088 and 0.03 < below < 0.046
    side = abs(edge - 0.279) < 0.024 and v > 0.66
    hem = 0.945 < v < 0.957
    return code(clamp(0.66 + 0.34 * light / 58, 0.7, 1.03), side or hem or neck, alpha)


def paint_shorts(u, v, _pixel, light, _pixels):
    side = abs(u - 0.255) < 0.016 or abs(u - 0.745) < 0.016
    shade = 0.94 if v < 0.14 else clamp(0.7 + 0.3 * light / 27, 0.74, 1.05)
    return code(shade, side, 0 if v > 0.475 else 255)


def paint_skirt(_u, v, pixel, light, _pixels):
    shade = 0.8 if v < 0.3 else clamp(0.62 + 0.38 * light / 45, 0.66, 1.04)
    return code(shade, 0.89 < v < 0.93, pixel[3])


def paint_hair(_u, _v, pixel, light, _pixels):
    return code(clamp(0.55 + light / 85, 0.5, 1.75), False, pixel[3])


# 履き口の下に線の入った靴下
def paint_socks(top):
    image = Image.new("RGBA", (8, 1024), code(1))
    image.paste(code(1, alpha=0), (0, 0, 8, round(top * 1024)))
    image.paste(code(1, True), (0, round((top + 0.012) * 1024), 8, round((top + 0.024) * 1024)))
    return image


# 素肌に、スカートや短パンの下のインナーを足す
def paint_skin(male, width):
    inner = 0.565 if male else 0.6
    white, bottom = 0, 255

    def paint(u, v, pixel, _light, pixels):
        r, g, b, alpha = pixel
        cloth = lambda kind: (0, kind, 255, alpha)
        leg = u < 0.24 or u > 0.76
        if male and leg and v > 0.905:
            # 元の長い靴下を、すぐ上の肌の色で消す
            r, g, b, _ = pixels[int(0.898 * width) * width + int(u * width)]
        elif (0.485 < v < inner) if leg else (0.43 < v < 0.6):
            return cloth(bottom)
        elif not male and not leg and 0.13 < v < 0.31 and b > 205 and r < 240:
            return cloth(white)
        return r, g, min(b, r), alpha

    return paint


class Builder:
    """必要なものだけを集めて書き出す"""

    def __init__(self, base):
        self.base = base
        self.binary = bytearray()
        self.views, self.accessors, self.images, self.textures = [], [], [], []
        self.materials, self.properties, self.meshes, self.skins = [], [], [], []
        self.nodes = [
            {k: v for k, v in node.items() if k not in ("mesh", "skin", "extras")}
            for node in base.json["nodes"]
        ]
        self.roots = list(base.json["scenes"][0]["nodes"])
        self.shared = {}

    def view(self, data, **options):
        self.binary += b"\0" * (-len(self.binary) % 4)
        self.views.append(
            {"buffer": 0, "byteOffset": len(self.binary), "byteLength": len(data), **options}
        )
        self.binary += data
        return len(self.views) - 1

    def accessor(self, values, kind, component, *, bounds=False, **options):
        flat = list(values) if kind == "SCALAR" else [c for value in values for c in value]
        view = self.view(struct.pack("<%d%s" % (len(flat), FORMATS[component]), *flat))
        accessor = {
            "bufferView": view,
            "componentType": component,
            "count": len(values),
            "type": kind,
            **options,
        }
        if bounds:
            accessor["min"] = [min(axis) for axis in zip(*values)]
            accessor["max"] = [max(axis) for axis in zip(*values)]
        self.accessors.append(accessor)
        return len(self.accessors) - 1

    # 同じ画像は1つにまとめる
    def texture(self, image, lossless):
        key = (image.size, image.tobytes())
        if key in self.shared:
            return self.shared[key]
        self.shared[key] = len(self.textures)
        data = io.BytesIO()
        image.save(data, "WEBP", lossless=lossless, quality=90, exact=lossless, method=6)
        self.images.append({"mimeType": "image/webp", "bufferView": self.view(data.getvalue())})
        self.textures.append(
            {"sampler": 0, "extensions": {"EXT_texture_webp": {"source": len(self.images) - 1}}}
        )
        return self.shared[key]

    # 色を塗らない画像
    def plain_texture(self, source, index, size):
        image = source.image(index)
        image.thumbnail((size, size))
        return self.texture(image, False)

    def material(self, source, name, new_name, image=None):
        found = next(p for p in source.vrm["materialProperties"] if p["name"] == name)
        properties = json.loads(json.dumps(found))
        properties["name"] = new_name
        textures = properties["textureProperties"]
        if image:
            main = self.texture(image, True)
        else:
            main = self.plain_texture(source, textures["_MainTex"], 512)
        kept = {"_MainTex": main, "_ShadeTexture": main}
        for key, size in (("_SphereAdd", 128), ("_OutlineWidthTexture", 256)):
            if key in textures:
                kept[key] = self.plain_texture(source, textures[key], size)
        properties["textureProperties"] = kept
        properties["vectorProperties"]["_EmissionColor"] = [0, 0, 0, 1]
        values = properties["floatProperties"]
        values["_IndirectLightIntensity"] = 0
        if "SKIN" in name or "FaceMouth" in name:
            # 灰色になりがちな肌の影を、血色のある色に
            values["_ShadeShift"], values["_ShadeToony"] = -0.1, 0.727
            properties["vectorProperties"]["_ShadeColor"] = [1, 0.851, 0.812, 1]
        if "SKIN" in name:
            properties["vectorProperties"]["_Color"] = [1, 0.957, 0.933, 1]
        self.properties.append(properties)
        self.materials.append({"name": new_name, "extensions": {"KHR_materials_unlit": {}}})
        return len(self.materials) - 1

    def add(self, name, shape, materials, joints, inverses, targets=()):
        used = sorted({j for js, ws in zip(shape.joints, shape.weights) for j, w in zip(js, ws) if w})
        index = {old: new for new, old in enumerate(used)}
        weights = []
        for values in shape.weights:
            scaled = [round(w * 255) for w in values]
            scaled[scaled.index(max(scaled))] += 255 - sum(scaled)
            weights.append(scaled)
        slots = [
            [index[j] if w else 0 for j, w in zip(js, ws)]
            for js, ws in zip(shape.joints, shape.weights)
        ]
        normals = [[round(clamp(c, -1, 1) * 127) for c in n] + [0] for n in shape.normals]
        normal_view = self.view(b"".join(struct.pack("<4b", *n) for n in normals), byteStride=4)
        self.accessors.append(
            {
                "bufferView": normal_view,
                "componentType": 5120,
                "normalized": True,
                "count": len(normals),
                "type": "VEC3",
            }
        )
        attributes = {
            "NORMAL": len(self.accessors) - 1,
            "POSITION": self.accessor(shape.points, "VEC3", 5126, bounds=True),
            "TEXCOORD_0": self.accessor(shape.uvs, "VEC2", 5126),
            "JOINTS_0": self.accessor(slots, "VEC4", 5121),
            "WEIGHTS_0": self.accessor(weights, "VEC4", 5121, normalized=True),
        }
        morphs = [{"POSITION": self.accessor(t, "VEC3", 5126, bounds=True)} for t in targets]
        primitives = []
        for key, faces in shape.faces.items():
            primitive = {
                "attributes": attributes,
                "indices": self.accessor(faces, "SCALAR", 5123),
                "material": materials[key],
            }
            if morphs:
                primitive["targets"] = morphs
            primitives.append(primitive)
        self.meshes.append({"name": name, "primitives": primitives})
        self.skins.append(
            {
                "joints": [joints[j] for j in used],
                "inverseBindMatrices": self.accessor([inverses[j] for j in used], "MAT4", 5126),
            }
        )
        self.nodes.append({"name": name, "mesh": len(self.meshes) - 1, "skin": len(self.skins) - 1})
        self.roots.append(len(self.nodes) - 1)

    def write(self, path, vrm):
        data = {
            "asset": {"version": "2.0", "generator": "tools/build_models.py"},
            "extensionsUsed": [
                "VRM",
                "KHR_materials_unlit",
                "KHR_mesh_quantization",
                "EXT_texture_webp",
            ],
            "extensionsRequired": ["KHR_mesh_quantization", "EXT_texture_webp"],
            "scene": 0,
            "scenes": [{"nodes": self.roots}],
            "nodes": self.nodes,
            "meshes": self.meshes,
            "skins": self.skins,
            "materials": self.materials,
            "samplers": [{"magFilter": 9729, "minFilter": 9987}],
            "textures": self.textures,
            "images": self.images,
            "accessors": self.accessors,
            "bufferViews": self.views,
            "buffers": [{"byteLength": len(self.binary)}],
            "extensions": {"VRM": {**vrm, "materialProperties": self.properties}},
        }
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
        text += b" " * (-len(text) % 4)
        binary = bytes(self.binary) + b"\0" * (-len(self.binary) % 4)
        chunks = struct.pack("<I4s", len(text), b"JSON") + text
        chunks += struct.pack("<I4s", len(binary), b"BIN\0") + binary
        path.write_bytes(struct.pack("<4sII", b"glTF", 2, 12 + len(chunks)) + chunks)
        print(f"{path}: {path.stat().st_size / 1024:.0f} KB")


def add_body(builder, base, male):
    shape = Shape(base, "Body")
    for key in ("Tie", "HairBack"):
        shape.drop(key)
    (shape_shorts if male else shape_skirt)(shape)
    hide_shoulders(shape)
    if not male:
        hide_hips(shape)
    # 男は短い靴下、女は膝上まで
    sock_top = 0.925 if male else 0.668
    shape_socks(shape, sock_top)
    skin = base.json["skins"][1]
    feet = [skin["joints"].index(base.node(f"J_Bip_{side}_Foot")) for side in "RL"]
    shape_sneakers(shape, feet)
    shape.compact()

    def painted(name):
        index = next(p for p in base.vrm["materialProperties"] if p["name"] == name)
        image = base.image(index["textureProperties"]["_MainTex"])
        if "Shoes" in name:
            image = Image.new("RGBA", (32, 16), code(1))
            image.paste(code(1, True), (16, 0, 32, 16))
            return image
        image.thumbnail((1024, 1024))
        if "Tops" in name:
            return recolor(image, paint_top)
        if "Bottoms" in name:
            return recolor(image, paint_shorts if male else paint_skirt)
        return recolor(image, paint_skin(male, image.width))

    names = {"Tops": "Top", "Bottoms": "Bottom", "Shoes": "Shoes", "SKIN": "Skin"}
    materials = {}
    for name in shape.faces:
        if name == "Socks":
            shoes = next(key for key in shape.faces if "Shoes" in key)
            materials[name] = builder.material(base, shoes, name, paint_socks(sock_top))
            continue
        new_name = next(new for key, new in names.items() if key in name)
        materials[name] = builder.material(base, name, new_name, painted(name))
    inverses = base.read(skin["inverseBindMatrices"])
    builder.add("Body", shape, materials, skin["joints"], inverses)


# 使う表情だけを残した顔。戻り値は表情の設定
def add_face(builder, base):
    shape = Shape(base, "Face")
    groups = [
        g for g in base.vrm["blendShapeMaster"]["blendShapeGroups"] if g["presetName"] in EXPRESSIONS
    ]
    used = shape.compact()
    targets, kept = [], []
    for group in groups:
        moved = base.read(shape.targets[group["binds"][0]["index"]]["POSITION"])
        targets.append([moved[i] for i in used])
        bind = {"mesh": len(builder.meshes), "index": len(targets) - 1, "weight": 100}
        kept.append({**group, "binds": [bind], "materialValues": []})
    materials = {}
    for name in shape.faces:
        new_name = name.split("_00_", 1)[1].split("_")[0]
        image = None
        properties = next(p for p in base.vrm["materialProperties"] if p["name"] == name)
        main = properties["textureProperties"]["_MainTex"]
        if "FaceBrow" in name:
            image = recolor(base.image(main), lambda u, v, p, light, _: code(0.62, False, p[3]))
        if "SKIN" in name:
            # 布の印と重ならないよう、青を赤以下に
            image = recolor(base.image(main), lambda u, v, p, light, _: (p[0], p[1], min(p[2], p[0]), p[3]))
            new_name = "FaceSkin"
        if image:
            image.thumbnail((1024, 1024))
        materials[name] = builder.material(base, name, new_name, image)
    skin = base.json["skins"][0]
    inverses = base.read(skin["inverseBindMatrices"])
    builder.add("Face", shape, materials, skin["joints"], inverses, targets)
    return kept


# 髪と揺れる骨を頭に付ける。戻り値は揺れの設定
def add_hair(builder, base, source, name, style=None):
    nodes = source.json["nodes"]
    skin = source.json["skins"][2]
    inverses = source.read(skin["inverseBindMatrices"])
    head = source.node("J_Bip_C_Head")
    slot = skin["joints"].index(head)
    if style == "bob":
        shape = Shape(source, "Hair", [*FRINGE, *SCALP])
        shape_bob(shape, slot)
    elif style == "pony":
        shape = Shape(source, "Hair", [*FRINGE, *TAILS, *SCALP])
        tails = {i for faces in Shape(source, "Hair", TAILS).faces.values() for i in faces}
        root, move = shape_pony(shape, tails, slot)

        # 房の根元から先端までの骨を、毛束と同じ位置へ
        def turn(node, before, after):
            old = [a + b for a, b in zip(before, nodes[node]["translation"])]
            new = move(old)
            nodes[node]["translation"] = [a - b for a, b in zip(new, after)]
            if node in skin["joints"]:
                joint = skin["joints"].index(node)
                inverses[joint] = (*inverses[joint][:12], *(-c for c in new), 1.0)
            for child in nodes[node].get("children", []):
                turn(child, old, new)

        root = skin["joints"][root]
        place = [-c for c in inverses[slot][12:15]]
        turn(root, place, place)
        # 重力で垂れ、背中に当たって止まる太さの房
        tail = next(g for g in source.vrm["secondaryAnimation"]["boneGroups"] if root in g["bones"])
        tail.update(gravityPower=0.3, hitRadius=0.035)
    else:
        shape = Shape(source, "Hair")
    shape.compact()
    used = {skin["joints"][j] for js, ws in zip(shape.joints, shape.weights) for j, w in zip(js, ws) if w}

    index = {head: base.node("J_Bip_C_Head")}

    def copy(old):
        node = {k: v for k, v in nodes[old].items() if k not in ("children", "extras")}
        builder.nodes.append(node)
        index[old] = new = len(builder.nodes) - 1
        children = [copy(child) for child in nodes[old].get("children", [])]
        if children:
            node["children"] = children
        return new

    def moves(old):
        return old in used or any(moves(child) for child in nodes[old].get("children", []))

    for child in nodes[head]["children"]:
        if nodes[child]["name"].startswith("HairJoint") and moves(child):
            builder.nodes[index[head]].setdefault("children", []).append(copy(child))

    materials = {}
    for key in shape.faces:
        properties = next(p for p in source.vrm["materialProperties"] if p["name"] == key)
        image = recolor(source.image(properties["textureProperties"]["_MainTex"]), paint_hair)
        materials[key] = builder.material(source, key, name, image)
    builder.add(name, shape, materials, [index.get(j) for j in skin["joints"]], inverses)

    return [
        {**group, "bones": [index[b] for b in group["bones"]], "colliderGroups": [0, 1]}
        for group in source.vrm["secondaryAnimation"]["boneGroups"]
        if all(b in index for b in group["bones"])
    ]


def build(folder, target, male):
    sex = "Male" if male else "Female"
    base = Source(folder / f"Base_{sex}.vrm")
    builder = Builder(base)
    groups = add_face(builder, base)
    add_body(builder, base, male)

    # 0番と1番は、髪がめり込むのを防ぐ頭と胸の球
    sample = Source(folder / "HairSample_Female.vrm")
    colliders = [
        {**group, "node": base.node(name)}
        for name in ("J_Bip_C_Head", "J_Bip_C_UpperChest")
        for group in sample.vrm["secondaryAnimation"]["colliderGroups"]
        if group["node"] == sample.node(name)
    ]
    springs = []
    short = ("Male", "HairShort", None) if male else ("Female", "HairShort", "bob")
    for hair, name, style in (short, ("Female", "HairPony", "pony")):
        springs += add_hair(builder, base, Source(folder / f"HairSample_{hair}.vrm"), name, style)
    animation = base.vrm["secondaryAnimation"]
    for group in animation["boneGroups"]:
        if group.get("comment") == "Skirt":
            springs.append({**group, "colliderGroups": [i + 2 for i in group["colliderGroups"]]})
    colliders += animation["colliderGroups"]

    meta = {k: v for k, v in base.vrm["meta"].items() if k != "texture"}
    vrm = {
        **base.vrm,
        "meta": meta,
        "blendShapeMaster": {"blendShapeGroups": groups},
        "secondaryAnimation": {"boneGroups": springs, "colliderGroups": colliders},
        "firstPerson": {**base.vrm["firstPerson"], "meshAnnotations": []},
    }
    builder.write(target / f"{'boy' if male else 'girl'}.vrm", vrm)


if __name__ == "__main__":
    folders = [Path(sys.argv[1])] * 2, [Path(sys.argv[2])] * 2
    with ProcessPoolExecutor() as pool:
        list(pool.map(build, *folders, (True, False)))
