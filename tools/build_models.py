"""VRoid Studioのサンプルモデル(CC0)から、ゲーム用の軽いVRMを作る。

使い方: python3 tools/build_models.py <元のVRMのフォルダー> src/render/models
元のVRM: Base_Male、Base_Female
入手元: https://opengameart.org/content/vroid-studio-cc0-models
Pillowが必要。

色を塗る画像の約束。塗る側は src/render/paint.ts
- 服、靴、靴下、髪、眉: 赤が明るさ(128で等倍)、緑が差し色の割合
- 肌: 青が赤より強い点は、下の色のインナー
"""

import io
import json
import math
import struct
import sys
from concurrent.futures import ProcessPoolExecutor
from copy import copy
from pathlib import Path

from models.drawing import draw_faces
from models.face import BOY, GIRL, jaw_target, paint_ears, reshape, shape_face
from models.hair import make_hair, paint_locks
from models.maths import clamp, cross, smooth, unit
from models.wear import DARK, LIGHT, above, cut_skin, cut_wear, drape, has_collar, hiding
from PIL import Image, ImageDraw

COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
FORMATS = {5120: "b", 5121: "B", 5123: "H", 5125: "I", 5126: "f"}

# 明るさをそろえた肌の色。女、男の順
FLAT_SKIN = ((255, 227, 210), (255, 215, 173))
# 元の体の画像の、平均の肌の色
BODY_SKIN = (243, 208, 184)
BONES = ("C_Hips", "R_UpperLeg", "L_UpperLeg", "R_Foot", "L_Foot")
# 影の部分で、肌の色に掛ける割合
SKIN_SHADOW = (0.86, 0.64, 0.56)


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

    def __init__(self, source, prefix):
        mesh = source.mesh(prefix)
        attributes = mesh["primitives"][0]["attributes"]
        self.points = [list(p) for p in source.read(attributes["POSITION"])]
        self.normals = source.read(attributes["NORMAL"])
        self.uvs = source.read(attributes["TEXCOORD_0"])
        self.joints = source.read(attributes["JOINTS_0"])
        self.weights = source.read(attributes["WEIGHTS_0"])
        self.faces = {}
        for primitive in mesh["primitives"]:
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

    # 同じ頂点を使う、別の形
    def part(self, faces):
        other = copy(self)
        other.faces = faces
        other.compact()
        return other

    def add_cloth(self, name, cloth):
        first = len(self.points)
        self.points += cloth.points
        self.normals += cloth.normals
        self.uvs += cloth.uvs
        for weights in cloth.weights:
            top = sorted(weights.items(), key=lambda item: -item[1])[:4]
            total = sum(w for _, w in top)
            top += [(0, 0)] * (4 - len(top))
            self.joints.append([j for j, _ in top])
            self.weights.append([w / total for _, w in top])
        self.faces.setdefault(name, []).extend(first + i for face in cloth.faces for i in face)

    # 使う頂点だけを残す
    def compact(self):
        used = sorted({i for faces in self.faces.values() for i in faces})
        index = {old: new for new, old in enumerate(used)}
        self.faces = {name: [index[i] for i in faces] for name, faces in self.faces.items()}
        for key in ("points", "normals", "uvs", "joints", "weights"):
            values = getattr(self, key)
            setattr(self, key, [values[i] for i in used])


def triples(faces):
    return [faces[i : i + 3] for i in range(0, len(faces), 3)]


# 上着の画像で、襟の場所
def is_collar(uvs):
    return all(0.325 < u < 0.675 and v < 0.245 for u, v in uvs)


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


# 腕を上げると肩から突き抜ける、袖の中の肌を外す。戻り値は外した三角形
def hide_shoulders(shape):
    cuff, collar, _ = map(max, zip(*(shape.points[i] for i in set(shape.faces_of("Tops")))))
    faces = shape.faces_of("SKIN")
    hidden = {
        i
        for i, (x, y, _) in ((i, shape.points[i]) for i in set(faces))
        if 0.085 < abs(x) < cuff - 0.06 and 1 < y < collar
    }
    triangles = triples(faces)
    faces[:] = [i for t in triangles if not hidden.issuperset(t) for i in t]
    return [t for t in triangles if hidden.issuperset(t)]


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


# 履き口の下に線の入った靴下
def paint_socks(top):
    image = Image.new("RGBA", (8, 1024), code(1))
    image.paste(code(1, alpha=0), (0, 0, 8, round(top * 1024)))
    image.paste(code(1, True), (0, round((top + 0.012) * 1024), 8, round((top + 0.024) * 1024)))
    return image


# 左が生地、右が差し色で、下ほど明るい
def paint_plain():
    image = Image.new("RGBA", (32, 32))
    for x in range(32):
        for y in range(32):
            shade = DARK + (LIGHT - DARK) * (y + 0.5) / 32
            image.putpixel((x, y), code(shade, x >= 16))
    return image


# 素肌に、スカートや短パンの下のインナーを足す
def paint_skin(male, width):
    inner = 0.565 if male else 0.6
    tone = FLAT_SKIN[male]

    def paint(u, v, pixel, _light, pixels):
        r, g, b, alpha = pixel
        leg = u < 0.24 or u > 0.76
        if male and leg and v > 0.905:
            # 元の長い靴下を、すぐ上の肌の色で消す
            r, g, b, _ = pixels[int(0.898 * width) * width + int(u * width)]
        elif (0.485 < v < inner) if leg else (0.43 < v < 0.6):
            return 0, 0, 255, alpha
        elif not male and not leg and 0.13 < v < 0.31 and b > 205 and r < 240:
            # 袖ぐりからのぞく上のインナーを、肌の色で消す
            r, g, b = BODY_SKIN
        # 元の陰影を弱めて、平らな肌の色へ
        color = [c * (0.6 + 0.4 * p / q) for c, p, q in zip(tone, (r, g, b), BODY_SKIN)]
        # 顎の下に落ちる影。首の横の継ぎ目までに薄く
        side = abs(u - 0.5)
        if side < 0.046 and v < 0.099 - side * 0.32:
            deep = 0.7 * (1 - smooth(side, 0.015, 0.046))
            color = [c * (1 - (1 - k) * deep) for c, k in zip(color, SKIN_SHADOW)]
        r, g, b = (round(clamp(c, 0, 255)) for c in color)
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
        if "SKIN" in name:
            # 灰色になりがちな肌の影を、血色のある色に
            values["_ShadeShift"], values["_ShadeToony"] = -0.1, 0.727
            properties["vectorProperties"]["_ShadeColor"] = [1, 0.851, 0.812, 1]
        if "Hair" in new_name:
            # 毛束は閉じた形なので、裏側と透過の処理は不要
            values["_CullMode"], values["_BlendMode"] = 2, 0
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
    fit = BOY if male else GIRL
    for i in set(shape.faces_of("SKIN")):
        if shape.points[i][1] > fit.chin - 0.02:
            shape.points[i] = reshape(fit, shape.points[i])
    skin = base.json["skins"][1]
    bones = {name: skin["joints"].index(base.node(f"J_Bip_{name}")) for name in BONES}
    cloth = drape(shape, male, [bones["R_UpperLeg"], bones["L_UpperLeg"]], bones["C_Hips"])
    shoulders = hide_shoulders(shape)
    if not male:
        hide_hips(shape)
    # 男は短い靴下、女は膝上まで
    sock_top = 0.925 if male else 0.668
    shape_socks(shape, sock_top)
    shape_sneakers(shape, [bones["R_Foot"], bones["L_Foot"]])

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
    skin_name, tops_name = (next(n for n in shape.faces if key in n) for key in ("SKIN", "Tops"))
    materials["Plain"] = builder.material(base, tops_name, "TopPlain", paint_plain())
    inverses = base.read(skin["inverseBindMatrices"])

    def add(name, part):
        builder.add(name, part, materials, skin["joints"], inverses)

    # 着替える服は、それぞれ別の形。どれかの服で隠れる肌は、服ごとに切り分ける
    tops = shape.faces.pop(tops_name)
    bare = triples(shape.faces[skin_name])
    over = above(cloth, shape, bare + shoulders)

    def hidden(name):
        depths = hiding(name, male)
        return {i for i, point in over.items() if all(depth(point) > 0 for depth in depths)}

    under = {name: hidden(name) for name in ("WearTee", "WearSleeveless")}
    torso = [t for t in bare if any(not inside.isdisjoint(t) for inside in under.values())]
    shape.faces[skin_name] = [i for t in bare if t not in torso for i in t]
    add("Body", shape.part(shape.faces))
    shown = [i for t in torso if not under["WearSleeveless"].issuperset(t) for i in t]
    add("WearPolo", shape.part({tops_name: tops, skin_name: shown}))
    for name in under:
        collar = [i for t in triples(tops) if is_collar([shape.uvs[i] for i in t]) for i in t]
        part = shape.part({tops_name: collar} if has_collar(name, male) else {})
        part.add_cloth(skin_name, cut_skin(shape, torso + shoulders, over, name, male))
        part.add_cloth("Plain", cut_wear(cloth, name, male))
        part.compact()
        add(name, part)


# 描いた表情を載せた顔。戻り値は、笑ったときに顎を下げる設定
def add_face(builder, base, male):
    fit = BOY if male else GIRL
    shape = Shape(base, "Face")
    shape_face(shape, male)
    shape.compact()
    ink, brow = draw_faces(male, fit.drop)
    brows = Image.merge("RGBA", (Image.new("L", brow.size, 92), *[Image.new("L", brow.size, 0)] * 2, brow))
    tone = FLAT_SKIN[male]
    skin_image = Image.new("RGBA", (512, 512), (*tone, 255))
    paint_ears(skin_image, ImageDraw.Draw(skin_image), tuple(round(c * k) for c, k in zip(tone, SKIN_SHADOW)))
    images = {"SKIN": skin_image, "Ink": ink, "Brow": brows}
    sources = {"SKIN": "Face_00_SKIN", "Ink": "FaceEyeline", "Brow": "FaceBrow"}
    names = {"SKIN": "FaceSkin", "Ink": "FaceInk", "Brow": "FaceBrow"}
    materials = {}
    for key, image in images.items():
        found = next(p["name"] for p in base.vrm["materialProperties"] if sources[key] in p["name"])
        materials[key] = builder.material(base, found, names[key], image)
    skin = base.json["skins"][0]
    bind = {"mesh": len(builder.meshes), "index": 0, "weight": 100}
    inverses = base.read(skin["inverseBindMatrices"])
    builder.add("Face", shape, materials, skin["joints"], inverses, [jaw_target(shape, male)])
    return [{"name": "Joy", "presetName": "joy", "isBinary": False, "binds": [bind], "materialValues": []}]


# 髪と揺れる骨を頭に付ける。戻り値は揺れの設定
def add_hair(builder, base, male, name, style):
    head = base.node("J_Bip_C_Head")
    hair = make_hair(male, style)
    skin = base.json["skins"][0]
    inverse = base.read(skin["inverseBindMatrices"])[skin["joints"].index(head)]
    joints, inverses, springs = [head], [inverse], []
    for chain in hair.chains:
        parent, origin = head, [-c for c in inverse[12:15]]
        for i, joint in enumerate(chain.joints):
            node = {"name": f"{chain.name}{i}", "translation": [a - b for a, b in zip(joint, origin)]}
            builder.nodes.append(node)
            index = len(builder.nodes) - 1
            builder.nodes[parent].setdefault("children", []).append(index)
            if i == 0:
                hits = [0, 1] if chain.name == "HairTail" else []
                springs.append({**chain.spring, "bones": [index], "colliderGroups": hits})
            # 一番先は、向きを決めるだけの骨
            if i < len(chain.joints) - 1:
                joints.append(index)
                inverses.append((*inverse[:12], *(-c for c in joint), 1.0))
            parent, origin = index, joint
    tops = next(p["name"] for p in base.vrm["materialProperties"] if "Tops" in p["name"])
    materials = {"Hair": builder.material(base, tops, name, paint_locks(male))}
    builder.add(name, hair, materials, joints, inverses)
    return springs


def build(folder, target, male):
    sex = "Male" if male else "Female"
    base = Source(folder / f"Base_{sex}.vrm")
    builder = Builder(base)
    groups = add_face(builder, base, male)
    add_body(builder, base, male)

    # 0番と1番は、房がめり込むのを防ぐ頭と胸の球
    colliders = [
        {
            "node": base.node(name),
            "colliders": [{"offset": dict(zip("xyz", at)), "radius": radius} for radius, *at in spheres],
        }
        for name, spheres in (
            ("J_Bip_C_Head", [(0.092, 0, 0.1, 0)]),
            ("J_Bip_C_UpperChest", [(0.1, 0, 0, 0.01), (0.07, -0.05, 0.06, -0.02), (0.07, 0.05, 0.06, -0.02)]),
        )
    ]
    springs = []
    for name, style in (("HairShort", "short"), ("HairPony", "pony")):
        springs += add_hair(builder, base, male, name, style)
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
