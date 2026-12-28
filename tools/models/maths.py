"""モデル作りで使う計算"""

import math


def clamp(value, low, high):
    return min(high, max(low, value))


def smooth(value, start, end):
    t = clamp((value - start) / (end - start), 0, 1)
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    return a + (b - a) * t


def mix(p, q, t):
    return [a + (b - a) * t for a, b in zip(p, q)]


def add(p, q, scale=1.0):
    return [a + b * scale for a, b in zip(p, q)]


def minus(p, q):
    return [a - b for a, b in zip(p, q)]


def unit(v):
    length = math.hypot(*v) or 1
    return [c / length for c in v]


def cross(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


# (位置, 値) の並びから補間した値
def table(rows, at):
    if at <= rows[0][0]:
        return rows[0][1]
    for (a, x), (b, y) in zip(rows, rows[1:]):
        if at <= b:
            return lerp(x, y, (at - a) / (b - a))
    return rows[-1][1]


# 全部の点を通るなめらかな線の、tの位置 (0〜1)
def along(points, t):
    last = len(points) - 1
    t = clamp(t, 0, 1) * last
    i = min(int(t), last - 1)
    q, r = points[i], points[i + 1]
    # 両端では、線をそのまま延ばした点を仮に置く
    p = points[i - 1] if i else [2 * a - b for a, b in zip(q, r)]
    s = points[i + 2] if i + 2 <= last else [2 * b - a for a, b in zip(q, r)]
    t -= i
    return [
        0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t**2 + (3 * b - a - 3 * c + d) * t**3)
        for a, b, c, d in zip(p, q, r, s)
    ]


def curve(points, steps=8):
    if len(points) == 1:
        return points
    count = (len(points) - 1) * steps
    return [along(points, i / count) for i in range(count + 1)]
