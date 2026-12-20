"""Read back the packed scene in a fresh Blender process, without unpacking it."""

import argparse
from collections import Counter
from hashlib import sha256
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from sources import ASSETS, CACHE, MANIFEST


def digest(file):
    return sha256(file.read_bytes()).hexdigest()


def world(p):
    return Vector((p[0], -p[2], p[1]))


def packed_maps(plan):
    files = [f for asset in MANIFEST["assets"].values() for f in asset["files"].values()]
    files += json.loads((ASSETS / "aircon-source.json").read_bytes())["files"]
    known = {f["sha256"] for f in files} | set(plan["maps"].values())
    used = set()
    spaces = Counter()
    for image in bpy.data.images:
        if not image.users or image.source != "FILE":
            continue
        assert image.packed_file, image.name
        key = sha256(image.packed_file.data).hexdigest()
        assert key in known, image.name
        used.add(key)
        space = image.colorspace_settings.name
        assert space in ("sRGB", "Non-Color"), image.name
        if key in plan["maps"].values():
            assert space == "Non-Color", image.name
        spaces[space] += 1
    assert set(plan["maps"].values()) <= used and spaces["sRGB"]
    return dict(unique=len(used), colorSpaces=spaces)


def fixtures(scene, plan):
    parts = json.loads((ASSETS / "level/hardware.json").read_bytes())["parts"]
    linked = {}
    remaining = [obj for obj in scene.objects if "assembly" in obj]
    error = 0
    for item in plan["fixtures"]:
        name = item["name"]
        origin = world(item["p"])
        candidates = (o for o in remaining if o.data.name == name and o["assembly"] == item["tag"])
        obj = min(candidates, key=lambda o: (o.matrix_world.translation - origin).length)
        remaining.remove(obj)
        mesh = obj.data
        assert linked.setdefault(name, mesh) == mesh
        assert abs(obj.color[0] - item["wear"] / 255) < 1e-6
        error = max(error, (obj.matrix_world.translation - origin).length)
        for i, key in enumerate("uvw"):
            axis = obj.matrix_world.to_3x3().col[i] * parts[name]["size"][i]
            error = max(error, (axis - world(item[key])).length)
        assert error < 1e-4, (name, error)
    assert not remaining and linked
    for name, mesh in linked.items():
        uv = np.empty(2 * len(mesh.loops), dtype=np.float32)
        mesh.uv_layers["UVMap"].data.foreach_get("uv", uv)
        assert np.isfinite(uv).all() and np.ptp(uv) > 0, name
        assert all(mat and mat.node_tree for mat in mesh.materials), name
        assert all(p.material_index < len(mesh.materials) for p in mesh.polygons), name
    return dict(
        count=len(plan["fixtures"]),
        meshes=len(linked),
        maxErrorMetres=error,
        triangles=sum(len(m.loop_triangles) for m in linked.values()),
    )


def cameras(scene, plan, station):
    views = {"Reference": station["camera"], **plan["views"]}
    assert len(scene.timeline_markers) == len(views)
    frames = {}
    for i, (label, config) in enumerate(views.items()):
        frame = 1 + i * 10
        marker = scene.timeline_markers[label]
        assert marker.frame == frame and marker.camera
        scene.frame_set(frame)
        cam = scene.camera
        assert cam == marker.camera, label
        assert (cam.location - world(config["eye"])).length < 1e-4
        look = (world(config["target"]) - cam.location).normalized()
        assert (look + cam.matrix_world.to_3x3().col[2]).length < 1e-5
        assert cam.data.sensor_fit == "VERTICAL"
        fov = 2 * math.atan(cam.data.sensor_height / (2 * cam.data.lens))
        assert abs(math.degrees(fov) - config["fovY"]) < 1e-4
        frames[label] = frame
    scene.frame_set(1)
    return frames


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--folder", type=Path, default=CACHE.parent)
    parser.add_argument("--views", nargs="*", default=[])
    parser.add_argument("--samples", type=int, default=32)
    parser.add_argument("--percent", type=int, default=75)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    if not bpy.app.background or bpy.data.filepath:
        raise RuntimeError("Use --background --factory-startup --disable-autoexec")
    folder = args.folder.resolve()
    path = folder / "Polar-Relay-Winter.blend"
    plan = json.loads((folder / "level.json").read_bytes())
    station = json.loads((folder / "station.json").read_bytes())
    assert plan["station"] == digest(folder / "station.json")
    assert all(digest(ASSETS / "level" / name) == h for name, h in plan["hashes"].items())
    bpy.ops.wm.open_mainfile(filepath=str(path), load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    assert not bpy.data.libraries and scene.render.engine == "CYCLES"
    assert scene.render.resolution_x == station["frame"]["width"]
    assert scene.render.resolution_y == station["frame"]["height"]
    meshes = [o.data for o in scene.objects if o.type == "MESH"]
    result = dict(
        blender=bpy.app.version_string,
        scene=digest(folder / "level.json"),
        packed=digest(path),
        samples=scene.cycles.samples,
        instances=len(meshes),
        meshes=len(set(meshes)),
        maps=packed_maps(plan),
        fixtures=fixtures(scene, plan),
        frames=cameras(scene, plan, station),
    )
    print("Checked", result, flush=True)
    (folder / "winter-check.json").write_text(json.dumps(result, indent=2) + "\n")
    assert 1 <= args.percent <= 100 and args.samples > 0
    scene.cycles.samples = args.samples
    scene.render.resolution_percentage = args.percent
    for label in args.views:
        scene.frame_set(result["frames"][label])
        assert scene.camera == scene.timeline_markers[label].camera
        target = folder / ("Winter-" + label + ".png")
        scene.render.filepath = str(target)
        bpy.ops.render.render(write_still=True)
        proof = dict(
            packed=result["packed"],
            view=label,
            frame=scene.frame_current,
            samples=args.samples,
            percent=args.percent,
            png=digest(target),
        )
        target.with_suffix(".json").write_text(json.dumps(proof, indent=2) + "\n")
        print("Rendered", label, flush=True)


if __name__ == "__main__":
    main()
