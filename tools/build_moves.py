"""ラケットのモデルと、テニスの動きをBlenderで作る。

使い方: /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \\
          -P tools/build_moves.py -- src/render/models [確認用.blend]
出力: racket.glb、moves.json
確認用の.blendを指定すると、動きごとのアクションを付けた人物を保存する。Blenderで開いて再生できる。
キーポーズは tools/moves/clips.py にある。
"""

import base64
import json
import struct
import sys
import tempfile
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parent / "moves"))

import clips  # noqa: E402
import figure  # noqa: E402
import racket  # noqa: E402
from timeline import Clip  # noqa: E402

# 打点の時刻0がちょうどコマに乗る値
FPS = 40

ARM = ("Shoulder", "UpperArm", "LowerArm", "Hand")
LEG = ("UpperLeg", "LowerLeg", "Foot")
LIMBS = [f"{side}{part}" for parts in (ARM, LEG) for side in ("right", "left") for part in parts]


# Blenderの+Yが正面、+Zが上から、Three.jsの-Zが正面、+Yが上へ
def vector(v):
    return [v.x, v.z, -v.y]


def quaternion(q):
    return [q.x, q.z, -q.y, q.w]


# 1コマ分の値。src/render/moves.ts と同じ並び
def row(pose, controls):
    turn = pose.turn
    values = vector(controls["hips_at"])
    values += quaternion(turn["hips"]) + quaternion(turn["upperChest"])
    for name in LIMBS:
        parent = turn[figure.PARENTS[name]]
        values += quaternion(parent.inverted() @ turn[name])
    return [*values, controls["hold"], controls["hold_at"]]


def bake(clip):
    count = round((clip.end - clip.start) * FPS)
    rows = []
    for i in range(count + 1):
        controls = clip.controls(clip.start + i / FPS)
        rows.append(row(figure.solve(clip.skeleton, controls), controls))
    values = [round(max(-1, min(1, v)) * 32767) for r in rows for v in r]
    return {
        "start": clip.start,
        "frames": count + 1,
        "loop": clip.loop,
        "grip": [clip.tracks[name].at(0)[0] for name in ("roll", "roll_l")],
        "carry": clip.carry,
        "data": base64.b64encode(struct.pack(f"<{len(values)}h", *values)).decode(),
    }


def fingers():
    turns = {}
    for side, name in figure.SIDES.items():
        for i, part in enumerate(("Proximal", "Intermediate", "Distal")):
            for finger in figure.FINGERS:
                turns[f"{name}{finger}{part}"] = quaternion(figure.curl(side, finger, i))
        for i, part in enumerate(("Metacarpal", "Proximal", "Distal")):
            turns[f"{name}Thumb{part}"] = quaternion(figure.thumb(side, i))
    return {name: [round(v, 4) for v in q] for name, q in turns.items()}


def main():
    folder, *blend = sys.argv[sys.argv.index("--") + 1 :]
    folder = Path(folder)
    model = folder / "boy.vrm"
    bpy.ops.wm.read_factory_settings(use_empty=True)
    held = racket.create_racket()
    racket.export_racket(held, folder / "racket.glb")

    skeleton = figure.Skeleton(model)
    made = {name: Clip(skeleton, keys, loop) for name, (keys, loop) in clips.all_clips().items()}
    data = {
        "fps": FPS,
        "hipHeight": round(skeleton.at["hips"].z, 4),
        "hold": {"point": vector(figure.HOLD_POINT), "angle": figure.HOLD_ANGLE},
        "fingers": fingers(),
        "clips": {name: bake(clip) for name, clip in made.items()},
    }
    (folder / "moves.json").write_text(json.dumps(data, separators=(",", ":")) + "\n")

    if blend:
        save_blend(Path(blend[0]).resolve(), model, skeleton, held, made)


def save_blend(path, model, skeleton, held, made):
    scene = bpy.context.scene
    scene.render.fps = FPS
    with tempfile.TemporaryDirectory() as scratch:
        actor = figure.Actor(model, skeleton, held, scratch)
        for name, clip in made.items():
            for target in (actor.rig, held):
                target.animation_data_create().action = bpy.data.actions.new(
                    name if target is actor.rig else f"{name}.racket"
                )
                target.animation_data.action.use_fake_user = True
            for i in range(round((clip.end - clip.start) * FPS) + 1):
                actor.apply(clip.pose(clip.start + i / FPS), keyframe=i + 1)
        bpy.ops.file.pack_all()
        bpy.ops.wm.save_as_mainfile(filepath=str(path))


main()
