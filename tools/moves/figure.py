"""人物の骨格。手、足、腰、胸の位置と向きから、すべての関節の回転を求める。

座標は+Xが右、+Yが正面、+Zが上。回転は腕を横に伸ばした元の姿勢からの差。
"""

import json
import math
import struct
from pathlib import Path

import bpy
from mathutils import Matrix, Quaternion, Vector

RIGHT, FORWARD, UP = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
IDENTITY = Quaternion()

SIDES = {"R": "right", "L": "left"}
FINGERS = ("Index", "Middle", "Ring", "Little")

# ラケットを握る手の、手首から見たグリップの中心、先端の向き、指1本ごとの曲げ(度)
HOLD_POINT = Vector((0.0745, 0.012, -0.0235))
HOLD_ANGLE = math.radians(24)
CURL = {"Index": (48, 72, 48), "Middle": (62, 76, 50), "Ring": (68, 78, 50), "Little": (72, 76, 48)}
SPREAD = {"Index": 14, "Middle": 3, "Ring": -4, "Little": -10}
# グリップを巻く親指の、関節ごとの向き。元の向きは人差し指側の斜め前
THUMB_REST = Vector((0.7, 0.7, 0)).normalized()
THUMB = (Vector((0.84, 0.36, -0.42)), Vector((0.87, -0.1, -0.5)), Vector((0.88, -0.42, 0.2)))


def frame(axis, normal):
    """axisを1列目、normalに近い向きを2列目とする向き"""
    x = axis.normalized()
    z = x.cross(normal).normalized()
    y = z.cross(x)
    return Matrix((x, y, z)).transposed().to_quaternion()


def between(rest_axis, rest_normal, axis, normal):
    return frame(axis, normal) @ frame(rest_axis, rest_normal).inverted()


# 手首が無理なく曲がる範囲(度)。手のひら側、甲側、親指側、小指側
FLEX, EXTEND, RADIAL, ULNAR = 50, 55, 20, 33


def wrist_angles(side, hand, forearm):
    """手のひら側と親指側への曲げ(度)。逆側は負"""
    ahead = hand.inverted() @ forearm.normalized()
    return (
        math.degrees(math.atan2(ahead.z, ahead.x if side == "R" else -ahead.x)),
        math.degrees(math.asin(max(-1, min(1, -ahead.y)))),
    )


def limited(side, hand, forearm):
    """手首の曲がる範囲に収めた手の向き"""
    flex, bent = wrist_angles(side, hand, forearm)
    sign = 1 if side == "R" else -1
    # 真後ろへ折れた向きに近いほどまっすぐに戻し、手のひら側と甲側の間の飛びを防止
    flex = max(-EXTEND, min(FLEX, flex)) * min(1, (180 - abs(flex)) / 90)
    wanted = math.radians(flex), math.radians(max(-ULNAR, min(RADIAL, bent)))
    ahead = Vector((sign * math.cos(wanted[0]) * math.cos(wanted[1]), -math.sin(wanted[1]), math.sin(wanted[0]) * math.cos(wanted[1])))
    return (hand @ ahead).rotation_difference(forearm) @ hand


# 軸まわりのひねりだけを取り出した角度
def twist_angle(rotation, axis):
    angle = 2 * math.atan2(Vector(rotation[1:]).dot(axis), rotation[0])
    return (angle + math.pi) % math.tau - math.pi


class Skeleton:
    """VRMの関節の元の位置"""

    def __init__(self, path):
        data = Path(path).read_bytes()
        length = struct.unpack("<I", data[12:16])[0]
        source = json.loads(data[20 : 20 + length])
        nodes = source["nodes"]
        parents = {c: i for i, n in enumerate(nodes) for c in n.get("children", [])}
        self.at, self.node = {}, {}
        for bone in source["extensions"]["VRM"]["humanoid"]["humanBones"]:
            i, place = bone["node"], Vector()
            self.node[bone["bone"]] = nodes[i]["name"]
            while i is not None:
                x, y, z = nodes[i].get("translation", (0, 0, 0))
                place += Vector((x, -z, y))
                i = parents.get(i)
            self.at[bone["bone"]] = place

    def between(self, start, end):
        return self.at[end] - self.at[start]


# 関節2つの脚や腕を、先端がtargetに届くよう曲げる。poleは曲がった関節の向き
def bend(root, target, upper, lower, pole):
    along = target - root
    reach = upper + lower
    distance = min(max(along.length, abs(upper - lower) + 0.01), reach * 0.9995)
    along.normalize()
    out = (pole - along * pole.dot(along)).normalized()
    ahead = (upper**2 - lower**2 + distance**2) / (2 * distance)
    height = math.sqrt(max(0, upper**2 - ahead**2))
    middle = root + along * ahead + out * height
    return middle, root + along * distance, out.cross(along)


def curl(side, finger, joint):
    sign = 1 if side == "R" else -1
    angle = math.radians(CURL[finger][joint])
    spread = math.radians(SPREAD[finger]) if joint == 0 else 0
    return Quaternion(UP, -sign * spread) @ Quaternion(FORWARD, sign * angle)


def thumb(side, joint):
    sign = 1 if side == "R" else -1
    mirror = lambda v: Vector((v.x * sign, v.y, v.z))
    turns = [IDENTITY] + [mirror(THUMB_REST).rotation_difference(mirror(v)) for v in THUMB]
    return turns[joint].inverted() @ turns[joint + 1]


def hold_frame(side):
    """手から見たグリップの中心、先端の向き、手のひらの向き"""
    sign = 1 if side == "R" else -1
    point = Vector((HOLD_POINT.x * sign, HOLD_POINT.y, HOLD_POINT.z))
    tip = Vector((math.sin(HOLD_ANGLE) * sign, math.cos(HOLD_ANGLE), 0))
    return point, tip, -UP


class Pose:
    """1コマ分の関節の回転と位置"""

    def __init__(self):
        self.turn, self.at = {}, {}


# 腰から頭までと、ラケットの位置と向き
def torso(skeleton, c):
    pose = Pose()
    turn, at = pose.turn, pose.at
    between_ = skeleton.between

    at["hips"] = skeleton.at["hips"] + c["hips_at"]
    turn["hips"] = c["hips"]
    share = IDENTITY.slerp(c["hips"].inverted() @ c["chest"], 1 / 3)
    order = ("hips", "spine", "chest", "upperChest")
    for parent, child in zip(order, order[1:]):
        at[child] = at[parent] + turn[parent] @ between_(parent, child)
        turn[child] = turn[parent] @ share
    chest = turn["upperChest"]
    at["neck"] = at["upperChest"] + chest @ between_("upperChest", "neck")
    turn["neck"] = chest.slerp(c["head"], 0.4)
    at["head"] = at["neck"] + turn["neck"] @ between_("neck", "head")
    turn["head"] = c["head"]

    tip, normal = c["racket_tip"].normalized(), c["racket_face"]
    pose.racket = (c["grip"], tip, (normal - tip * normal.dot(tip)).normalized())
    return pose


def grasp(pose, c, side, roll):
    """ラケットを握る手首の位置と手の向き。rollは面に対する手のひらの角度"""
    grip, tip, normal = pose.racket
    point, hold_tip, palm = hold_frame(side)
    palm_out = Quaternion(tip, math.radians(roll)) @ (normal if side == "R" else -normal)
    hand = between(hold_tip, palm, tip, palm_out)
    place = grip if side == "R" else grip + tip * c["hold_at"]
    return place - hand @ point, hand


def solve(skeleton, c):
    """cは腰、胸、ラケット、左手、足の位置と向き"""
    pose = torso(skeleton, c)

    # ラケットを左手だけで持つ動きでは、右手は自由
    if "wrist_r" in c:
        arm(skeleton, pose, "R", c["wrist_r"], c["elbow_r"], c["hand_r"], c["loose_r"])
    else:
        wrist, held = grasp(pose, c, "R", c["roll"])
        arm(skeleton, pose, "R", wrist, c["elbow_r"], held=held, hold=1)

    # 左手。holdが1でラケットに添え、0で自由
    wrist, held = c["wrist_l"], None
    if c["hold"] > 0:
        place, held = grasp(pose, c, "L", c["roll_l"])
        wrist = wrist.lerp(place, c["hold"])
    arm(skeleton, pose, "L", wrist, c["elbow_l"], c["hand_l"], c["loose_l"], held, c["hold"])

    for side in "RL":
        leg(skeleton, pose, side, c[f"foot_{side.lower()}"], c[f"step_{side.lower()}"])
    return pose


# 腕につられて上がり、前へ出る肩。戻り値は鎖骨の位置と回転、腕の付け根の位置
def shoulder_of(skeleton, pose, side, wrist):
    sign = 1 if side == "R" else -1
    start, upper = f"{SIDES[side]}Shoulder", f"{SIDES[side]}UpperArm"
    chest = pose.turn["upperChest"]
    place = pose.at["upperChest"] + chest @ skeleton.between("upperChest", start)
    root = place + chest @ skeleton.between(start, upper)
    aim = (chest.inverted() @ (wrist - root)).normalized()
    raised = math.radians(32) * max(0, aim.z) ** 1.3 - math.radians(5) * max(0, -aim.z)
    ahead = math.radians(20) * aim.y + math.radians(8) * max(0, -aim.x * sign)
    clavicle = Quaternion(UP, sign * ahead) @ Quaternion(FORWARD, -sign * raised)
    turn = chest @ clavicle
    return place, turn, place + turn @ skeleton.between(start, upper)


# 胴の関節ごとの、そこから上の太さ。横の半径、前後の中心と半径(m)
TRUNK = {"hips": (0.155, 0.012, 0.115), "spine": (0.135, 0.02, 0.1), "chest": (0.13, 0.025, 0.1), "upperChest": (0.15, 0.028, 0.098)}


def buried(pose, root, elbow, wrist):
    """腕が胴にめり込んだ深さ(m)"""
    deepest = 0.0
    for point in (root.lerp(elbow, 0.6), elbow, elbow.lerp(wrist, 0.4)):
        for name, above in zip(TRUNK, (*list(TRUNK)[1:], "neck")):
            inside = pose.turn[name].inverted() @ (point - pose.at[name])
            if 0 < inside.z < (pose.at[above] - pose.at[name]).length:
                wide, middle, deep = TRUNK[name]
                deepest = max(deepest, (1 - math.hypot(inside.x / wide, (inside.y - middle) / deep)) * deep)
    return deepest


def reach(skeleton, c, side):
    """腕の付け根から、ラケットを握る手首への向き"""
    pose = torso(skeleton, c)
    wrist, _ = grasp(pose, c, side, c["roll" if side == "R" else "roll_l"])
    return (wrist - shoulder_of(skeleton, pose, side, wrist)[2]).normalized()


def strains(skeleton, c, side, rolls, swings):
    """握りの角度と、ひじの向きを振る角度ごとの、手首と前腕の無理と、胴へのめり込み"""
    pose = torso(skeleton, c)
    sign = 1 if side == "R" else -1
    lower = f"{SIDES[side]}LowerArm"
    first = skeleton.between(f"{SIDES[side]}UpperArm", lower)
    second = skeleton.between(lower, f"{SIDES[side]}Hand")
    axis = second.normalized()
    pole = c["elbow_r" if side == "R" else "elbow_l"]
    table = []
    for roll in rolls:
        wrist, hand = grasp(pose, c, side, float(roll))
        *_, root = shoulder_of(skeleton, pose, side, wrist)
        along = (wrist - root).normalized()
        row = []
        for swing in swings:
            aim = Quaternion(along, math.radians(float(swing))) @ pole
            middle, end, hinge = bend(root, wrist, first.length, second.length, aim)
            forearm = end - middle
            flex, bent = wrist_angles(side, hand, forearm)
            twist = math.degrees(twist_angle(between(second, UP * sign, forearm, hinge).inverted() @ hand, axis))
            row.append(
                (max(0, abs(flex) - 25) / 20) ** 2
                + (max(0, bent - 5, -bent - 15) / 12) ** 2
                + (max(0, abs(twist) - 50) / 25) ** 2
                + (buried(pose, root, middle, end) / 0.02) ** 2
            )
        table.append(row)
    return table


# freeは自由な手の向き、looseは前腕に沿わせる割合。heldはラケットを握る手の向き、holdは握る強さ
def arm(skeleton, pose, side, wrist, pole, free=None, loose=1.0, held=None, hold=0.0):
    name = SIDES[side]
    sign = 1 if side == "R" else -1
    turn, at = pose.turn, pose.at
    shoulder, upper, lower = f"{name}Shoulder", f"{name}UpperArm", f"{name}LowerArm"
    at[shoulder], turn[shoulder], root = shoulder_of(skeleton, pose, side, wrist)

    first, second = skeleton.between(upper, lower), skeleton.between(lower, f"{name}Hand")
    middle, end, hinge = bend(root, wrist, first.length, second.length, pole)
    at[upper], at[lower], at[f"{name}Hand"] = root, middle, end
    hinge_rest = UP * sign
    turn[upper] = between(first, hinge_rest, middle - root, hinge)
    turn[lower] = between(second, hinge_rest, end - middle, hinge)
    axis = second.normalized()
    twist = lambda hand: twist_angle(turn[lower].inverted() @ hand, axis)

    hand = turn[lower]
    if free is not None and loose < 1:
        free = limited(side, free, end - middle)
        # 前腕がひねれる範囲への制限。真後ろに近いほど戻し、左右の間の飛びを防止
        angle = twist(free)
        eased = max(-math.pi / 2, min(math.pi / 2, angle)) * min(1, (math.pi - abs(angle)) / (math.pi / 2))
        hand = nearer(hand, Quaternion(end - middle, eased - angle) @ free, 1 - loose)
    if held is not None:
        hand = nearer(hand, held, hold)
    # 手首のひねりは前腕と分け合う
    angle = twist(hand)
    pose.twist = {**getattr(pose, "twist", {}), side: math.degrees(angle)}
    turn[lower] = turn[lower] @ Quaternion(axis, angle * 0.65)
    turn[f"{name}Hand"] = hand
    pose.wrist = {**getattr(pose, "wrist", {}), side: wrist_angles(side, hand, end - middle)}


# 近い向きを通る補間
def nearer(start, end, amount):
    return start.slerp(end if start.dot(end) >= 0 else -end, amount)


# placeは足裏の位置、stepは(向き、かかとの上がり、横への傾き)の度数
def leg(skeleton, pose, side, place, step):
    name = SIDES[side]
    turn, at = pose.turn, pose.at
    upper, lower, foot, toes = (f"{name}{part}" for part in ("UpperLeg", "LowerLeg", "Foot", "Toes"))
    yaw, heel, tilt = step
    heading = Quaternion(UP, math.radians(yaw))
    sole = heading @ Quaternion(RIGHT, -math.radians(heel)) @ Quaternion(FORWARD, math.radians(tilt))
    # かかとを上げるときはつま先、つま先を上げるときはかかとが中心
    ball = Vector((skeleton.at[toes].x, skeleton.at[toes].y + (0.035 if heel >= 0 else -0.19), 0))
    neutral = Vector((skeleton.at[toes].x, skeleton.at[toes].y - 0.08, 0))
    ankle = place + heading @ (ball - neutral) + sole @ (skeleton.at[foot] - ball)
    at[upper] = at["hips"] + turn["hips"] @ skeleton.between("hips", upper)
    first, second = skeleton.between(upper, lower), skeleton.between(lower, foot)
    pole = (heading @ FORWARD) * 0.65 + (turn["hips"] @ FORWARD) * 0.35
    pole.z = 0.15
    middle, end, hinge = bend(at[upper], ankle, first.length, second.length, pole)
    at[lower], at[foot] = middle, end
    turn[upper] = between(first, -RIGHT, middle - at[upper], hinge)
    turn[lower] = between(second, -RIGHT, end - middle, hinge)
    turn[foot] = sole


PARENTS = {
    "hips": None, "spine": "hips", "chest": "spine", "upperChest": "chest",
    "neck": "upperChest", "head": "neck",
}  # fmt: skip
for _side in SIDES.values():
    PARENTS.update(
        {
            f"{_side}Shoulder": "upperChest",
            f"{_side}UpperArm": f"{_side}Shoulder",
            f"{_side}LowerArm": f"{_side}UpperArm",
            f"{_side}Hand": f"{_side}LowerArm",
            f"{_side}UpperLeg": "hips",
            f"{_side}LowerLeg": f"{_side}UpperLeg",
            f"{_side}Foot": f"{_side}LowerLeg",
        }
    )


class Actor:
    """Blenderに読み込んだ人物。姿勢の確認と、.blendへの保存に使う"""

    def __init__(self, path, skeleton, racket, scratch):
        copy = Path(scratch) / f"{Path(path).stem}.glb"
        copy.write_bytes(Path(path).read_bytes())
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(copy))
        self.objects = [o for o in bpy.data.objects if o not in before]
        self.rig = next(o for o in self.objects if o.type == "ARMATURE")
        self.skeleton, self.racket = skeleton, racket
        for o in self.objects:
            if o.name.startswith(("HairPony", "Icosphere")) or o.type == "EMPTY":
                o.hide_render = o.hide_viewport = True
        for bone in self.rig.pose.bones:
            bone.rotation_mode = "QUATERNION"
        self.fingers()

    def bone(self, name):
        return self.rig.pose.bones[self.skeleton.node[name]]

    def fingers(self):
        for side, name in SIDES.items():
            for finger in FINGERS:
                for i, part in enumerate(("Proximal", "Intermediate", "Distal")):
                    self.local(f"{name}{finger}{part}", curl(side, finger, i))
            for i, part in enumerate(("Proximal", "Intermediate", "Distal")):
                self.local(f"{name}Thumb{part}", thumb(side, i))

    # 親から見た回転を、Blenderの骨の向きに直して設定
    def local(self, name, rotation):
        bone = self.bone(name)
        rest = bone.bone.matrix_local.to_quaternion()
        bone.rotation_quaternion = rest.inverted() @ rotation @ rest

    def apply(self, pose, keyframe=None):
        for name, parent in PARENTS.items():
            rotation = pose.turn[name]
            if parent:
                rotation = pose.turn[parent].inverted() @ rotation
            self.local(name, rotation)
            if keyframe is not None:
                self.bone(name).keyframe_insert("rotation_quaternion", frame=keyframe)
        hips = self.bone("hips")
        rest = hips.bone.matrix_local.to_quaternion()
        hips.location = rest.inverted() @ (pose.at["hips"] - self.skeleton.at["hips"])
        grip, tip, normal = pose.racket
        self.racket.rotation_mode = "QUATERNION"
        self.racket.location = grip
        self.racket.rotation_quaternion = between(UP, -FORWARD, tip, normal)
        if keyframe is not None:
            hips.keyframe_insert("location", frame=keyframe)
            self.racket.keyframe_insert("location", frame=keyframe)
            self.racket.keyframe_insert("rotation_quaternion", frame=keyframe)
