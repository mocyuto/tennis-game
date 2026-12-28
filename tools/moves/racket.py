"""実寸(全長68.5 cm)のラケットを作る。

右手の中心が原点、+Zが先端、-Yがフォアハンド側の面。
書き出すと、Three.jsでは+Yが先端、+Zがフォアハンド側の面になる。
"""

import math

import bmesh
import bpy
from mathutils import Vector

# 原点から見た、グリップの下端と上端、面の中心
BUTT, HANDLE_TOP, CENTER = -0.05, 0.155, 0.465
# 面の内側の半径
HALF_WIDTH, HALF_HEIGHT = 0.119, 0.158

COLORS = {
    "Frame": (0.9, 0.2, 0.2, 1),
    "FrameDark": (0.05, 0.05, 0.07, 1),
    "Grip": (0.95, 0.95, 0.95, 1),
    "Strings": (1, 1, 0.9, 1),
    "Bed": (1, 1, 1, 1),
    "Outline": (0.05, 0.03, 0.05, 1),
}


def material(name):
    found = bpy.data.materials.get(name)
    if found:
        return found
    made = bpy.data.materials.new(name)
    made.diffuse_color = COLORS[name]
    return made


def add_object(name, points, faces, parent):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces)
    mesh.materials.append(material(name.split(".")[0]))
    made = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(made)
    made.parent = parent
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for face in bm.faces:
        face.smooth = True
    bm.to_mesh(mesh)
    bm.free()
    return made


# 輪を順につないだ筒の面
def tube_faces(count, columns, closed):
    faces = []
    for i in range(count if closed else count - 1):
        for j in range(columns):
            a, b = i * columns + j, i * columns + (j + 1) % columns
            c, d = ((i + 1) % count) * columns + j, ((i + 1) % count) * columns + (j + 1) % columns
            faces.append((a, b, d, c))
    if not closed:
        faces.append(tuple(range(columns)))
        faces.append(tuple(range((count - 1) * columns, count * columns)))
    return faces


# XZ平面の線に沿った、角の丸い断面の棒。wideは面の中、deepは面に垂直な向きの半径
def sweep(path, wide, deep, closed=False, columns=10):
    points = []
    last = len(path) - 1
    for i, p in enumerate(path):
        if closed:
            along = path[(i + 1) % len(path)] - path[i - 1]
        else:
            along = path[min(i + 1, last)] - path[max(i - 1, 0)]
        side = Vector((along.z, 0, -along.x)).normalized()
        w = wide(i / last) if callable(wide) else wide
        d = deep(i / last) if callable(deep) else deep
        for j in range(columns):
            angle = j / columns * math.tau
            x = math.copysign(abs(math.cos(angle)) ** 0.7, math.cos(angle))
            y = math.copysign(abs(math.sin(angle)) ** 0.7, math.sin(angle))
            points.append(p + side * x * w + Vector((0, y * d, 0)))
    return points, tube_faces(len(path), columns, closed)


def hoop(angle, grow=0.0):
    return Vector(
        (
            math.sin(angle) * (HALF_WIDTH + 0.006 + grow),
            0,
            CENTER - math.cos(angle) * (HALF_HEIGHT + 0.006 + grow),
        )
    )


# テープを斜めに巻いた、角の丸い八角形のグリップ
def add_grip(root):
    rows, columns, turns = 45, 12, 9
    points = []
    for i in range(rows + 1):
        t = i / rows
        z = BUTT + (HANDLE_TOP - 0.012 - BUTT) * t
        flare = 1 + 0.2 * max(0, 1 - t / 0.09) ** 1.5
        for j in range(columns):
            angle = j / columns * math.tau
            edge = 1 + 0.035 * math.cos(angle * 8)
            lap = 1 + 0.045 * ((t * turns - angle / math.tau) % 1)
            points.append(
                (math.cos(angle) * 0.0158 * edge * lap * flare, math.sin(angle) * 0.0142 * edge * lap * flare, z)
            )
    add_object("Grip", points, tube_faces(rows + 1, columns, False), root)
    collar = [Vector((0, 0, z)) for z in (HANDLE_TOP - 0.014, HANDLE_TOP + 0.004)]
    add_object("FrameDark.collar", *sweep(collar, 0.0182, 0.0166, columns=16), root)


def add_frame(root):
    count = 56
    ring = [hoop(i / count * math.tau) for i in range(count)]
    add_object("Frame.hoop", *sweep(ring, 0.0066, 0.0115, closed=True), root)
    # 面の下で二股に分かれる柄
    join = math.radians(52)
    for side in (1, -1):
        start, end = Vector((side * 0.0085, 0, HANDLE_TOP - 0.01)), hoop(side * join)
        ahead = (hoop(side * (join + 0.05)) - end).normalized() * 0.2
        up = Vector((side * 0.01, 0, 0.17))
        path = []
        for i in range(11):
            t = i / 10
            h = (2 * t**3 - 3 * t**2 + 1, t**3 - 2 * t**2 + t, -2 * t**3 + 3 * t**2, t**3 - t**2)
            path.append(start * h[0] + up * h[1] + end * h[2] + ahead * h[3])
        add_object(f"Frame.shaft{side}", *sweep(path, lambda t: 0.0085 - 0.002 * t, 0.0112), root)
    # 先端を守る黒い縁
    guard = [hoop(math.radians(180 + a), 0.002) for a in range(-48, 49, 6)]
    add_object("FrameDark.guard", *sweep(guard, 0.0068, 0.0095), root)
    # 左右の差し色
    for side in (1, -1):
        stripe = [hoop(side * math.radians(a)) for a in range(72, 109, 6)]
        add_object(f"FrameDark.stripe{side}", *sweep(stripe, 0.0071, 0.012), root)


def add_strings(root):
    points, faces = [], []

    def line(a, b):
        first = len(points)
        side = Vector((0, 1, 0)).cross((b - a).normalized()) * 0.0011
        up = Vector((0, 0.0011, 0))
        for p in (a, b):
            points.extend((p + side, p + up, p - side, p - up))
        for j in range(4):
            k = (j + 1) % 4
            faces.append((first + j, first + k, first + 4 + k, first + 4 + j))

    for i in range(16):
        x = (i - 7.5) / 8.2
        end = math.sqrt(1 - x * x) * HALF_HEIGHT
        line(Vector((x * HALF_WIDTH, 0, CENTER - end)), Vector((x * HALF_WIDTH, 0, CENTER + end)))
    for i in range(19):
        z = (i - 9) / 9.8
        end = math.sqrt(1 - z * z) * HALF_WIDTH
        line(Vector((-end, 0, CENTER + z * HALF_HEIGHT)), Vector((end, 0, CENTER + z * HALF_HEIGHT)))
    add_object("Strings", points, faces, root)
    # 遠くからでも面が見えるよう、薄く重ねる板
    rim = [
        (math.sin(a) * HALF_WIDTH, 0, CENTER - math.cos(a) * HALF_HEIGHT)
        for a in (i / 40 * math.tau for i in range(40))
    ]
    add_object("Bed", rim, [tuple(range(40))], root)


# 裏返して膨らませた、輪郭線用の殻
def add_outline(root, thickness=0.0022):
    points, faces = [], []
    for part in [o for o in root.children if o.name.split(".")[0] in ("Frame", "FrameDark", "Grip")]:
        first = len(points)
        points += [v.co + v.normal * thickness for v in part.data.vertices]
        faces += [tuple(first + i for i in reversed(p.vertices)) for p in part.data.polygons]
    mesh = bpy.data.meshes.new("Outline")
    mesh.from_pydata(points, [], faces)
    mesh.materials.append(material("Outline"))
    made = bpy.data.objects.new("Outline", mesh)
    bpy.context.collection.objects.link(made)
    made.parent = root


def create_racket():
    root = bpy.data.objects.new("Racket", None)
    bpy.context.collection.objects.link(root)
    add_grip(root)
    add_frame(root)
    add_strings(root)
    add_outline(root)
    return root


# 同じ材質の部品をまとめて書き出す
def export_racket(root, path):
    bpy.ops.object.select_all(action="DESELECT")
    groups = {}
    for part in list(root.children):
        groups.setdefault(part.name.split(".")[0], []).append(part)
    copies = []
    for name, parts in groups.items():
        bm = bmesh.new()
        for part in parts:
            bm.from_mesh(part.data)
        mesh = bpy.data.meshes.new(f"Racket{name}")
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(material(name))
        copy = bpy.data.objects.new(f"Racket{name}", mesh)
        bpy.context.collection.objects.link(copy)
        copy.select_set(True)
        copies.append(copy)
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
        use_selection=True,
        export_texcoords=False,
        export_materials="EXPORT",
        export_animations=False,
        export_skins=False,
        export_morph=False,
    )
    for copy in copies:
        bpy.data.objects.remove(copy)
