"""Make a small Geometry Nodes scene from the editable R4 Cycles review.

Run in a fresh Blender background process with --source cycles.blend --out
Polar-Relay.blend. Neither the source file nor any original asset is saved over.
"""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import sys

import bpy
from mathutils import Matrix


def rig(library):
    # Standalone equivalent of the four operations in the node prototype.
    tree = bpy.data.node_groups.new("Polar Relay • linked parts", "GeometryNodeTree")
    tree.is_modifier = True
    for side in ("INPUT", "OUTPUT"):
        tree.interface.new_socket(name="Geometry", in_out=side, socket_type="NodeSocketGeometry")

    def make(kind, x, y):
        node = tree.nodes.new(kind)
        node.location = (x, y)
        node.width = 196
        return node

    points = make("NodeGroupInput", -670, 190)
    models = make("GeometryNodeCollectionInfo", -670, 40)
    models.inputs["Collection"].default_value = library
    models.inputs["Separate Children"].default_value = True
    models.inputs["Reset Children"].default_value = True
    slot = make("GeometryNodeInputNamedAttribute", -670, -280)
    slot.data_type = "INT"
    slot.inputs["Name"].default_value = "model"
    emit = make("GeometryNodeInstanceOnPoints", -360, 190)
    emit.inputs["Pick Instance"].default_value = True
    matrix = make("GeometryNodeInputNamedAttribute", -360, -240)
    matrix.data_type = "FLOAT4X4"
    matrix.inputs["Name"].default_value = "placement"
    apply = make("GeometryNodeSetInstanceTransform", -55, 190)
    result = make("NodeGroupOutput", 250, 190)
    link = tree.links.new
    link(points.outputs["Geometry"], emit.inputs["Points"])
    link(models.outputs["Instances"], emit.inputs["Instance"])
    link(slot.outputs["Attribute"], emit.inputs["Instance Index"])
    link(emit.outputs["Instances"], apply.inputs["Instances"])
    link(matrix.outputs["Attribute"], apply.inputs["Transform"])
    link(apply.outputs["Instances"], result.inputs["Geometry"])
    assert all(edge.is_valid for edge in tree.links)
    return tree


PAINT = "relay_paint"


def paint_shader(original, name):
    # Cycles' Object Info Color follows the instancer for Geometry Nodes.
    # Keep the shell shader intact. All linked parts share this one variant
    # that reads linear RGB and the metal mask from the placement instead.
    source = bpy.data.materials[original]
    material = source.copy()
    material.name = name
    material["source"] = source.name
    tree = material.node_tree
    obj = next(n for n in tree.nodes if n.bl_idname == "ShaderNodeObjectInfo")
    tint = tree.nodes.new("ShaderNodeAttribute")
    tint.attribute_type = "INSTANCER"
    tint.attribute_name = PAINT
    tint.location = obj.location
    tree.links.new(tint.outputs["Color"], obj.outputs["Color"].links[0].to_socket)
    if original == "M_Station":
        metal = next(n for n in tree.nodes if n.bl_idname == "ShaderNodeAttribute" and n.attribute_name == "metal")
        tree.links.new(tint.outputs["Alpha"], metal.outputs["Fac"].links[0].to_socket)
        tree.nodes.remove(metal)
    tree.nodes.remove(obj)
    return material


def key(obj):
    material = obj.material_slots[0].material
    return obj.data.name, material.get("source", material.name)


def paint(obj):
    return (*obj.color[:3], obj.get("metal", 0.0))


def identity(obj, matrix, rgba):
    # The sign of zero is immaterial. Preserve all other float32 bits.
    return key(obj), rgba, tuple(x + 0.0 for row in matrix for x in row)


def convert(scene, source):
    items = [obj for obj in scene.objects if obj.type == "MESH" and obj.name not in ("Shell", "Air")]
    assert len(items) == len(source["placements"])
    assert Counter(obj.data.name for obj in items) == Counter(p["model"] for p in source["placements"])
    expected = Counter(identity(obj, obj.matrix_world, paint(obj)) for obj in items)
    library = bpy.data.collections.new("Relay prototypes")
    shaders = {"M_Station": paint_shader("M_Station", "M_Placed"),
               "M_Exchanger": paint_shader("M_Exchanger", "M_PlacedExchanger")}
    # Collection Info indexes children by name. Stable numbered prefixes
    # keep the slots stable even across a save/reopen.
    prototypes = {key(obj): obj for obj in items}
    slots = {}
    for i, token in enumerate(sorted(prototypes)):
        slots[token] = i
        obj = prototypes[token].copy()
        obj.name = f"{i:03} {obj.data.name}"
        obj.matrix_world = Matrix.Identity(4)
        if token[1] in shaders:
            obj.material_slots[0].link = "OBJECT"
            obj.material_slots[0].material = shaders[token[1]]
        obj.color = (1, 1, 1, 1)
        if "metal" in obj:
            del obj["metal"]
        library.objects.link(obj)
    cloud = bpy.data.pointclouds.new("Relay transforms")
    cloud.resize(len(items))
    cloud.attributes.new("model", "INT", "POINT")
    cloud.attributes.new("placement", "FLOAT4X4", "POINT")
    cloud.attributes.new(PAINT, "FLOAT_COLOR", "POINT")
    for i, obj in enumerate(items):
        cloud.points[i].co = obj.matrix_world.translation
        cloud.attributes["model"].data[i].value = slots[key(obj)]
        cloud.attributes["placement"].data[i].value = obj.matrix_world
        cloud.attributes[PAINT].data[i].color = paint(obj)
    anchor = bpy.data.objects.new("Relay • instances", cloud)
    scene.collection.objects.link(anchor)
    anchor.modifiers.new("Shared parts", "NODES").node_group = rig(library)
    # Only the generated in-memory review is replaced. Leave the main
    # building shell, light faces, volume and camera exactly as loaded.
    bpy.data.batch_remove(ids=items)
    bpy.data.batch_remove(ids=[c for c in bpy.data.collections if not c.objects and not c.children])
    bpy.context.view_layer.update()
    return expected, len(prototypes)


def validate(expected):
    graph = bpy.context.evaluated_depsgraph_get()
    output = Counter()
    cloud = next(obj.data for obj in bpy.context.scene.objects if obj.type == "POINTCLOUD")
    paint_values = cloud.attributes[PAINT].data
    ids = set()
    for item in graph.object_instances:
        if item.is_instance and item.object.type == "MESH":
            i = item.persistent_id[0]
            assert 0 <= i < len(paint_values) and i not in ids
            ids.add(i)
            obj = item.object.original
            assert obj.material_slots[0].material.name in ("M_Placed", "M_PackedSnow", "M_PlacedExchanger")
            output[identity(obj, item.matrix_world, tuple(paint_values[i].color))] += 1
    warnings = [w.message for obj in bpy.context.scene.objects for mod in obj.modifiers
                for w in getattr(mod, "node_warnings", [])]
    print("Instances, matched, warnings:", output.total(), (output & expected).total(), warnings, flush=True)
    if output != expected:
        print("Missing", next(iter(expected-output), None), "unexpected", next(iter(output-expected), None))
    assert not warnings and output == expected
    assert len(bpy.data.meshes) == 8
    unit = bpy.data.meshes["Exchanger"]
    assert len(unit.materials) == 1 and "Casing" in unit.uv_layers
    assert all(bpy.data.images[name].packed_file for name in ("aircon-color.png", "aircon-surface.png"))
    assert len(bpy.context.scene.objects) == 4
    return output.total()


def compare_png(a, b):
    # Compare saved RGB code values, without a second view transform.
    import numpy as np

    def read(path):
        image = bpy.data.images.load(str(path), check_existing=False)
        try:
            image.colorspace_settings.name = "Non-Color"
            w, h = image.size
            pixels = np.empty(w * h * 4, dtype=np.float32)
            image.pixels.foreach_get(pixels)
            return np.rint(pixels.reshape((h, w, 4))[:, :, :3] * 255)
        finally:
            bpy.data.images.remove(image)

    original, packed = read(a), read(b)
    assert original.shape == packed.shape == (929, 1620, 3)
    delta = np.abs(original - packed)
    mean = delta.mean(axis=(0, 1), dtype=np.float64).tolist()
    p99 = float(np.percentile(delta.max(axis=2), 99))
    return dict(meanAbsoluteRGB=mean, p99MaxChannel=p99, peak=float(delta.max()),
                changedPixels=int(np.any(delta > 0, axis=2).sum()),
                passed=max(mean) <= 1 and p99 <= 8)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--render", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:])
    src, dest = args.source.resolve(), args.out.resolve()
    if not bpy.app.background or bpy.data.filepath or src == dest or src.suffix != ".blend" or dest.suffix != ".blend":
        raise RuntimeError("Use -b --factory-startup and a separate .blend destination")
    station = src.parent / "station.json"
    digest = lambda file: hashlib.sha256(file.read_bytes()).hexdigest()
    stamp = json.loads(src.with_suffix(".json").read_bytes())
    assert stamp["scene"] == digest(station) and stamp["haze"]
    assert stamp["script"] == digest(Path(__file__).with_name("scene.py"))
    assert stamp["coating"] == digest(Path(__file__).with_name("aircon_material.py"))
    source_hash = digest(src)
    bpy.ops.wm.open_mainfile(filepath=str(src), load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    count = len(scene.objects)
    expected, templates = convert(scene, json.loads(station.read_bytes()))
    validate(expected)
    scene.render.filepath = "//" + dest.with_suffix(".png").name
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                view = area.spaces.active
                view.region_3d.view_perspective = "CAMERA"
                view.overlay.show_overlays = False
    dest.parent.mkdir(exist_ok=True, parents=True)
    assert bpy.ops.wm.save_as_mainfile(filepath=str(dest), compress=True, copy=True) == {"FINISHED"}
    bpy.ops.wm.open_mainfile(filepath=str(dest), load_ui=False, use_scripts=False)
    total = validate(expected)
    assert source_hash == digest(src)
    evidence = dict(blender=bpy.app.version_string, script=digest(Path(__file__)),
                    scene=stamp["scene"], source=source_hash, packed=digest(dest),
                    sourceBytes=src.stat().st_size, packedBytes=dest.stat().st_size,
                    originalObjects=count, sceneObjects=len(bpy.context.scene.objects),
                    libraryObjects=templates, meshDatablocks=len(bpy.data.meshes),
                    exactTransformAndMaterialMatches=total)
    if args.render:
        assert digest(src.with_suffix(".png")) == stamp["png"]
        scene = bpy.context.scene
        assert scene.cycles.samples == stamp["samples"] and scene.render.resolution_percentage == 100
        scene.render.filepath = str(dest.with_suffix(".png"))
        assert bpy.ops.render.render(write_still=True) == {"FINISHED"}
        evidence.update(samples=stamp["samples"], originalPng=stamp["png"], png=digest(dest.with_suffix(".png")),
                        comparison=compare_png(src.with_suffix(".png"), dest.with_suffix(".png")))
    dest.with_suffix(".json").write_text(json.dumps(evidence, indent=2)+"\n")
    print(evidence)
    if args.render:
        assert evidence["comparison"]["passed"]


if __name__ == "__main__":
    main()
