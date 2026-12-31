"""キーポーズをなめらかにつなぎ、時刻ごとの姿勢を求める。"""

import math

import numpy as np
from mathutils import Quaternion, Vector

import figure
from figure import FORWARD, RIGHT, UP, frame

CENTER = 0.465


def turned(yaw, right=0.0, ahead=0.0):
    """yawは正で左向き。rightとaheadは上端が倒れる向きと角度(度)"""
    tilt = Vector((-math.radians(ahead), math.radians(right), 0))
    return rotation(tilt) @ Quaternion(UP, math.radians(yaw))


# 向きが軸、長さが角度(ラジアン)の回転
def rotation(vector):
    return Quaternion(vector.normalized(), vector.length) if vector.length > 1e-9 else Quaternion()


def key(time, at=(0, 0), **values):
    """1つのキーポーズ。

    at: 体の立つ位置(右, 前)。足のほかの位置は、ここから測る
    hips: (右, 前, 上のずれ, 向き, 右への傾き, 前への傾き)
    chest: (向き, 右への傾き, 前への傾き)
    ball: 面の中心。gripの代わりに使うと、gripを逆算する
    grip, tip, face: ラケットの握る位置、先端の向き、フォアハンド側の面の向き。3つ一緒に書く
    left: (手首の位置, 指の向き, 手のひらの向き)。向きを省くと前腕に沿わせる
    right: leftと同じ。ラケットを左手だけで持つ動きで使う
    right_foot, left_foot: (右, 前, 高さ, 向き, かかとの上がり, 傾き)
    face, roll, elbow_r, elbow_l: 目安。書き出すときに、手首と腕に無理のない向きへ変更
    """
    moved = lambda v: (v[0] + at[0], v[1] + at[1], *v[2:])
    for name in ("hips", "grip", "ball"):
        if name in values:
            values[name] = moved(values[name])
    for name in ("left", "right"):
        if name in values:
            place, *turn = values[name]
            values[name] = (moved(place), *turn)
    return {"time": time, **values}


# 行き過ぎのない3次の補間。loopは最後の値を最初につなげる
class Track:
    def __init__(self, times, values, loop):
        self.times, self.values = times, values
        count, size = len(times), len(values[0])
        self.slopes = [[0.0] * size for _ in times]
        if count < 2:
            return
        for k in range(size):
            step = [times[i + 1] - times[i] for i in range(count - 1)]
            rate = [(values[i + 1][k] - values[i][k]) / step[i] for i in range(count - 1)]
            for i in range(count):
                if 0 < i < count - 1:
                    before, after, w1, w2 = rate[i - 1], rate[i], step[i - 1], step[i]
                elif loop:
                    before, after, w1, w2 = rate[-1], rate[0], step[-1], step[0]
                else:
                    continue
                if before * after > 0:
                    a, b = 2 * w2 + w1, w2 + 2 * w1
                    self.slopes[i][k] = (a + b) / (a / before + b / after)

    def at(self, time):
        times, values = self.times, self.values
        if len(times) == 1 or time <= times[0]:
            return list(values[0])
        if time >= times[-1]:
            return list(values[-1])
        i = max(j for j in range(len(times) - 1) if times[j] <= time)
        h = times[i + 1] - times[i]
        t = (time - times[i]) / h
        a, b = 2 * t**3 - 3 * t**2 + 1, t**3 - 2 * t**2 + t
        c, d = -2 * t**3 + 3 * t**2, t**3 - t**2
        return [
            a * p + b * h * m + c * q + d * h * n
            for p, q, m, n in zip(values[i], values[i + 1], self.slopes[i], self.slopes[i + 1])
        ]


# 最後の軸をoffsetsだけずらした表。rateは1段の時間で無理なく動ける段数
def slide(table, offsets, rate):
    rows = np.full((len(offsets), *table.shape), np.inf)
    size = table.shape[-1]
    for row, d in zip(rows, offsets):
        row[..., max(0, d) : size + min(0, d)] = table[..., max(0, -d) : size - max(0, d)] + (d / rate) ** 2
    return rows


def cheapest(rows, step, rates, spans):
    """時刻ごとの表をたどる、無理と急な変化の合計が最も小さい道すじ"""
    offsets = [(a, b) for a in range(-spans[0], spans[0] + 1) for b in range(-spans[1], spans[1] + 1)]
    total, back = rows[0], []
    for row, dt in zip(rows[1:], step):
        moved = np.full((len(offsets), *row.shape), np.inf)
        for table, (a, b) in zip(moved, offsets):
            (n, m) = row.shape
            cost = (a / (rates[0] * dt)) ** 2 + (b / (rates[1] * dt)) ** 2
            here = slice(max(0, a), n + min(0, a)), slice(max(0, b), m + min(0, b))
            before = slice(max(0, -a), n - max(0, a)), slice(max(0, -b), m - max(0, b))
            table[here] = total[before] + cost
        back.append(moved.argmin(axis=0))
        total = row + moved.min(axis=0)
    at = np.unravel_index(np.argmin(total), total.shape)
    path = [at]
    for chosen in reversed(back):
        a, b = offsets[chosen[at]]
        at = (at[0] - a, at[1] - b)
        path.append(at)
    return path[::-1]


class Clip:
    def __init__(self, skeleton, keys, loop=False):
        self.skeleton, self.loop = skeleton, loop
        self.start, self.end = keys[0]["time"], keys[-1]["time"]
        self.tracks = {}
        self.collect(keys, {"hips": self.hips, "chest": self.chest})
        # 腕は胸から見た位置と向きでつなぎ、体の回転に合わせて弧を描かせる
        self.collect(
            keys,
            {
                "tip": self.racket,
                "left": self.hand("left"),
                "right": self.hand("right"),
                "elbow_r": self.elbow("elbow_r"),
                "elbow_l": self.elbow("elbow_l"),
                "roll": lambda k: {"roll": [k["roll"]], "roll_l": [0.0], "turn": [0.0]},
                "hold": lambda k: {"hold": [k["hold"]]},
                "hold_at": lambda k: {"hold_at": [k["hold_at"]]},
                "right_foot": self.foot("r"),
                "left_foot": self.foot("l"),
            },
        )

        self.settle_grip()
        self.settle_wrist()

    def collect(self, keys, readers):
        found = {}
        for k in keys:
            for name, read in readers.items():
                if name not in k:
                    continue
                for channel, value in read(k).items():
                    times, values = found.setdefault(channel, ([], []))
                    if len(value) == 4 and values and sum(a * b for a, b in zip(values[-1], value)) < 0:
                        value = [-v for v in value]
                    times.append(k["time"])
                    values.append(list(value))
        for channel, (times, values) in found.items():
            if times != sorted({*times}):
                raise ValueError(f"{channel}の時刻が重なるか、順番が逆: {times}")
            self.tracks[channel] = Track(times, values, self.loop)

    def hips(self, k):
        right, ahead, up, yaw, *tilt = (*k["hips"], 0, 0)[:6]
        return {"hips_at": (right, ahead, up), "hips": turned(yaw, *tilt)}

    def chest(self, k):
        return {"chest": turned(*k["chest"])}

    def torso(self, time):
        """胸の位置と向き"""
        hips = self.rotation("hips", time)
        chest = self.rotation("chest", time)
        share = Quaternion().slerp(hips.inverted() @ chest, 1 / 3)
        rest = self.skeleton
        place = rest.at["hips"] + Vector(self.tracks["hips_at"].at(time))
        turn = hips
        for start, end in (("hips", "spine"), ("spine", "chest"), ("chest", "upperChest")):
            place = place + turn @ rest.between(start, end)
            turn = turn @ share
        return place, chest

    def rotation(self, channel, time):
        return Quaternion(self.tracks[channel].at(time)).normalized()

    def racket(self, k):
        place, chest = self.torso(k["time"])
        tip = Vector(k["tip"]).normalized()
        grip = Vector(k["ball"]) - tip * CENTER if "ball" in k else Vector(k["grip"])
        inside = chest.inverted()
        return {
            "grip": inside @ (grip - place),
            "racket": inside @ frame(tip, Vector(k["face"])),
        }

    def hand(self, name):
        side, rest = ("r", RIGHT) if name == "right" else ("l", -RIGHT)

        def read(k):
            place, chest = self.torso(k["time"])
            wrist, *facing = (Vector(v) for v in k[name])
            inside = chest.inverted()
            found = {f"wrist_{side}": inside @ (wrist - place), f"loose_{side}": [0.0 if facing else 1.0]}
            if facing:
                found[f"hand_{side}"] = inside @ figure.between(rest, -UP, *facing)
            return found

        return read

    # ラケットを左手だけで持つ動きか
    @property
    def carry(self):
        return "wrist_r" in self.tracks

    def elbow(self, name):
        def read(k):
            _, chest = self.torso(k["time"])
            return {name: chest.inverted() @ Vector(k[name]).normalized()}

        return read

    def foot(self, side):
        def read(k):
            right, ahead, up, *step = (*k["right_foot" if side == "r" else "left_foot"], 0, 0)[:6]
            return {f"foot_{side}": (right, ahead, up), f"step_{side}": step}

        return read

    def controls(self, time):
        place, chest = self.torso(time)
        value = lambda name: Vector(self.tracks[name].at(time))
        lean, grip = Quaternion(), value("grip")
        if "lean" in self.tracks:
            lean = rotation(value("lean"))
            grip = grip + value("moved")
        racket = chest @ lean @ self.rotation("racket", time) @ Quaternion(RIGHT, math.radians(self.tracks["turn"].at(time)[0]))
        c = {
            "hips_at": value("hips_at"),
            "hips": self.rotation("hips", time),
            "chest": chest,
            "head": Quaternion().slerp(chest, 0.35),
            "grip": place + chest @ grip,
            "racket_tip": racket @ RIGHT,
            "racket_face": racket @ FORWARD,
            "elbow_r": chest @ value("elbow_r"),
            "elbow_l": chest @ value("elbow_l"),
        }
        for side in "rl" if self.carry else "l":
            c[f"wrist_{side}"] = place + chest @ value(f"wrist_{side}")
            c[f"hand_{side}"] = chest @ self.rotation(f"hand_{side}", time) if f"hand_{side}" in self.tracks else chest
            c[f"loose_{side}"] = self.tracks[f"loose_{side}"].at(time)[0]
        for name in ("roll", "roll_l", "hold", "hold_at"):
            c[name] = self.tracks[name].at(time)[0]
        for name in ("foot_r", "foot_l"):
            c[name] = value(name)
        for name in ("step_r", "step_l"):
            c[name] = tuple(self.tracks[name].at(time))
        return c

    def pose(self, time):
        return figure.solve(self.skeleton, self.controls(time))

    @property
    def moments(self):
        """腕の無理を調べる時刻。動きの速い打点の前後は細かく"""
        count = max(2, round((self.end - self.start) / 0.05))
        times = [self.start + (self.end - self.start) * i / count for i in range(count + 1)]
        if self.loop or self.start >= 0:
            return times
        return sorted({*(t for t in times if abs(t) > 0.11), *(i * 0.025 for i in range(-4, 5))})

    # 手首と前腕に無理のない、握りの角度(1振りの間は同じ)、面の返し、ひじの向きの選択
    def settle_grip(self):
        times = self.moments
        # 1秒で無理なく動かせる、面とひじの段数
        quick, slow = 80, 40
        angles, swings = np.arange(-180, 180, 10), np.arange(-100, 101, 20)
        size = len(angles)
        strain = {side: np.zeros((len(times), size, len(swings))) for side in "RL"}
        controls = [self.controls(t) for t in times]
        for i, c in enumerate(controls):
            for side in "RL":
                held = 1 if side == "R" else c["hold"] ** 2
                if held > 0 and not (side == "R" and self.carry):
                    strain[side][i] = held * np.array(figure.strains(self.skeleton, c, side, angles, swings))
        # 指定したひじの向きから離れるほど大きい無理
        for row in strain.values():
            row += (swings / 90) ** 2
        step = np.diff(times)
        # 打点では面の向きを変えない。繰り返す動きでは常に変えない
        free = np.array([0.0 if self.loop else 1 - math.exp(-((t / 0.07) ** 2)) for t in times])
        away = np.arange(size) - size // 2
        stay = (away[None, :] / (0.3 + 14 * free[:, None])) ** 2

        # 右手と左手の握りの角度の組み合わせごとの、面の返しと無理の合計
        wanted = self.tracks["roll"].at(0)[0]
        rights = np.arange(int(wanted) // 10 - 3, int(wanted) // 10 + 4)
        near = np.arange(-7, 8)
        easy = {side: strain[side].min(axis=2) for side in "RL"}
        pick = lambda row, offsets: row[(np.arange(size)[None, :] + offsets[:, None]) % size]
        total = None
        for i in range(len(times)):
            row = pick(easy["R"][i], rights)[:, None, :] + pick(easy["L"][i], np.arange(size) - size // 2)[None] + stay[i]
            total = row if total is None else row + slide(total, near, quick * step[i - 1]).min(axis=0)
        total = total.min(axis=2) + (rights[:, None] - wanted / 10) ** 2 * 0.3
        right, left = np.unravel_index(np.argmin(total), total.shape)
        right, left = rights[right], left - size // 2

        # 決めた握りでの、面の返しと右ひじの向き
        rolled = lambda table, roll: table[(np.arange(size) + roll) % size]
        rows = [
            rolled(strain["R"][i], right) + (rolled(easy["L"][i], left) + stay[i])[:, None]
            for i in range(len(times))
        ]
        path = cheapest(rows, step, (quick, slow), (7, 2))
        turn = [away[j] * 10 for j, _ in path]
        elbows = {"elbow_r": [swings[k] for _, k in path]}
        rows = [strain["L"][i][(j + left) % size][None, :] for i, (j, _) in enumerate(path)]
        elbows["elbow_l"] = [swings[k] for _, k in cheapest(rows, step, (1, slow), (0, 2))]

        self.tracks["roll"] = Track([0], [[right * 10.0]], False)
        self.tracks["roll_l"] = Track([0], [[left * 10.0]], False)
        self.tracks["turn"] = Track(times, [[float(a)] for a in turn], self.loop)
        for name, side in (("elbow_r", "R"), ("elbow_l", "L")):
            poles = []
            for t, c, swing in zip(times, controls, elbows[name]):
                axis = figure.reach(self.skeleton, self.controls(t), side)
                poles.append(list(c["chest"].inverted() @ Quaternion(axis, math.radians(swing)) @ c[name]))
            # 繰り返す動きの、つなぎ目での飛びを防止
            if self.loop:
                poles[-1] = poles[0]
            self.tracks[name] = Track(times, poles, self.loop)

    # 手首が曲がる範囲に収めるための、握る位置、ラケットの傾き、ひじの向きの最小限の変更
    def settle_wrist(self):
        if self.carry:
            return
        times = self.moments
        found = {name: [] for name in ("moved", "lean", "elbow_r", "elbow_l")}
        x = np.zeros(8)
        for time in times:
            c = self.controls(time)
            contact = 0.0 if self.loop else math.exp(-((time / 0.05) ** 2))
            x = self.relax(c, contact, x)
            changed, moved, lean = self.changed(c, contact, x)
            inside = c["chest"].inverted()
            found["moved"].append(inside @ moved)
            found["lean"].append(inside @ lean)
            for name in ("elbow_r", "elbow_l"):
                found[name].append(inside @ changed[name])
        for name, values in found.items():
            self.tracks[name] = Track(times, [list(v) for v in values], self.loop)

    # xは面の中心か握る位置のずれ(m)、ラケットの傾き、両ひじの振り(ラジアン)
    def changed(self, c, contact, x):
        tip, face = c["racket_tip"].normalized(), c["racket_face"].normalized()
        lean = tip * x[3] + face * x[4] + tip.cross(face) * x[5]
        turn = rotation(lean)
        # 打点では面の中心、ほかでは握る位置を軸に傾ける
        moved = Vector(x[:3]) + (tip - turn @ tip) * CENTER * contact
        swing = lambda name, angle: Quaternion(c["chest"] @ FORWARD, angle) @ c[name]
        return (
            {
                **c,
                "grip": c["grip"] + moved,
                "racket_tip": turn @ tip,
                "racket_face": turn @ face,
                "elbow_r": swing("elbow_r", x[6]),
                "elbow_l": swing("elbow_l", x[7]),
            },
            moved,
            lean,
        )

    def relax(self, c, contact, start):
        # 打点では、球の高さと面の向きを保つ
        keep = 1 - 0.75 * contact
        loose = np.array([0.12, 0.12, 0.12 * keep, 0.35 * keep, 0.35, 0.35 * keep, 0.6, 0.6])

        def cost(x):
            pose = figure.solve(self.skeleton, self.changed(c, contact, x)[0])
            over = []
            for side, held in (("R", 1), ("L", c["hold"])):
                flex, bent = pose.wrist[side]
                joints = [pose.at[figure.SIDES[side] + part] for part in ("UpperArm", "LowerArm", "Hand")]
                over += [
                    held * max(0, flex - figure.FLEX, -flex - figure.EXTEND) / 5,
                    held * max(0, bent - figure.RADIAL, -bent - figure.ULNAR) / 5,
                    held * max(0, abs(pose.twist[side]) - 90) / 20,
                    held * figure.buried(pose, *joints) / 0.02,
                ]
            return np.array([*over, *(x / loose), *((x - start) / (2 * loose))])

        x, damping = start.copy(), 1e-2
        now = cost(x)
        for _ in range(40):
            slope = np.array([(cost(x + step) - now) / 1e-4 for step in np.eye(8) * 1e-4]).T
            while damping < 1e6:
                move = np.linalg.solve(slope.T @ slope + damping * np.eye(8), -slope.T @ now)
                after = cost(x + move)
                if after @ after < now @ now:
                    break
                damping *= 4
            else:
                break
            done = now @ now - after @ after < 1e-6 * (now @ now)
            x, now, damping = x + move, after, damping / 4
            if done:
                break
        return x
