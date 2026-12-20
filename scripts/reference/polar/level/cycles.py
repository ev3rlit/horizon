"""Build the textured Polar Relay production scene. The R4 control is unchanged."""

import argparse
from collections import Counter
from hashlib import sha256
import json
import math
from pathlib import Path
import sys
import bpy
import numpy as np
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import scene as control
import sources
from materials import Surface
import aircon_source


def digest(file):
    return sha256(file.read_bytes()).hexdigest()


def create(name, verts, faces):
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts, [], faces)
    data.update()
    return data


def structure(scene, folder, plan, station):
    replaced = set(plan["replaced"])
    kept = [p for i, p in enumerate(station["placements"]) if i not in replaced] + plan["brackets"]
    original = station["placements"]
    station["placements"] = kept
    block = control.assemble(scene, station)
    station["placements"] = original
    palette = {}

    def finish(role, vertex=False):
        key = (role, vertex)
        if key not in palette:
            palette[key] = Surface(folder, plan, "Alloy / " + role + (" · kit" if vertex else "")).metal(
                role, vertex
            )
        return palette[key]

    table = {
        tuple(round(v, 3) for v in rgb): name
        for name, rgb in zip(station["finishes"], station["materials"])
    }
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        if obj.data.name in ("Block", "Cylinder"):
            role = table[tuple(round(c, 3) for c in obj.color[:3])]
            if role == "snow":
                role = "tread"
            elif (
                obj.name.startswith("rooftop") and role in ("steel", "patch") and obj.dimensions.z > 0.35
            ):
                role = "roof"
            elif obj.name.startswith("stairs") and role == "patch":
                role = "tread"
            obj.material_slots[0].link = "OBJECT"
            obj.material_slots[0].material = finish(role)
    for name in ("Shell", "Shelter", "Receiver", "Winch"):
        data = bpy.data.meshes[name]
        base = station if name == "Shell" else station["meshes"][name]
        emitter = data.materials[1] if name == "Shell" else None
        data.materials.clear()
        slots = {}
        for i, face in enumerate(base["triangles"]):
            role = station["finishes"][face["material"]]
            if role not in slots:
                slots[role] = len(data.materials)
                if role == "snow":
                    data.materials.append(Surface(folder, plan, "Snow / basin").snow())
                else:
                    data.materials.append(finish(role, True))
            data.polygons[i].material_index = slots[role]
        if emitter:
            diffusers(data, emitter, station["lights"], len(base["triangles"]), len(slots))
    return block


def diffusers(data, emitter, lights, triangles, slot):
    # A diffuser inside each fitting gives the wall its bounce.
    # Hide the auxiliary reflector rectangles behind the actual
    # glass in the camera, keeping the light transport intact.
    tree = emitter.node_tree
    lamp = next(n for n in tree.nodes if n.type == "EMISSION")
    masks = tree.nodes.new("ShaderNodeVertexColor")
    masks.layer_name = "Diffuser"
    masks.location = (-1030, 450)
    path = tree.nodes.new("ShaderNodeLightPath")
    path.location = (-1030, 190)
    blend = tree.nodes.new("ShaderNodeMixRGB")
    blend.location = (-520, 470)
    original = lamp.inputs["Color"].links[0].from_socket
    tree.links.new(path.outputs["Is Camera Ray"], blend.inputs[0])
    tree.links.new(original, blend.inputs[1])
    lens = data.uv_layers.new(name="Lens", do_init=False)
    # Blender may initialise a fresh UV set with the unit square on quads.
    # All window panes are rectangular, only lamp lenses have radial falloff.
    lens.data.foreach_set("uv", np.zeros(2 * len(data.loops), dtype=np.float32))
    uv = tree.nodes.new("ShaderNodeUVMap")
    uv.uv_map = lens.name
    uv.location = (-1640, 780)
    rad = tree.nodes.new("ShaderNodeVectorMath")
    rad.operation = "LENGTH"
    rad.location = (-1450, 780)
    tree.links.new(uv.outputs[0], rad.inputs[0])
    rolloff = tree.nodes.new("ShaderNodeMapRange")
    rolloff.interpolation_type = "SMOOTHERSTEP"
    rolloff.location = (-1240, 790)
    for i, v in enumerate((0.055, 0.5, 1, 0.0004)):
        rolloff.inputs[i + 1].default_value = v
    tree.links.new(rad.outputs["Value"], rolloff.inputs[0])
    falloff = tree.nodes.new("ShaderNodeVectorMath")
    falloff.operation = "SCALE"
    falloff.location = (-812, 665)
    tree.links.new(masks.outputs[0], falloff.inputs[0])
    tree.links.new(rolloff.outputs[0], falloff.inputs["Scale"])
    tree.links.new(falloff.outputs[0], blend.inputs[2])
    tree.links.new(blend.outputs[0], lamp.inputs["Color"])
    data.materials.append(emitter)
    colors = [(0, 0, 0)] * triangles
    for light in lights:
        face = data.polygons[len(colors)]
        face.material_index = slot
        power = light["radiance"]
        # Keep the distant aviation beacons and the two floodlights
        # visible through the scattering medium.
        flood = power[0] >= 55 and -8 < light["corner"][0] < -6
        beacon = power[1] < 0.12 * power[0]
        if flood or beacon:
            for i, uv in zip(
                face.loop_indices, ((-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)), strict=True
            ):
                lens.data[i].uv = uv
            limit = 95 if beacon else 151
        else:
            limit = 1.92 if power[0] > 20 else 1.36
        colors.append(tuple(limit * v / power[0] for v in power))
    control.pigment(data, "Diffuser", colors)


def hardware(scene, folder, plan, raw):
    layers = [Surface(folder, plan, "Kit / " + m["name"]).hardware(m) for m in raw["materials"]]
    meshes = {}
    for key in sorted(set(p["name"] for p in plan["fixtures"])):
        data = np.fromfile(folder / "harvest" / (key + ".verts"), "<f4").reshape((-1, 9))
        triangles = np.fromfile(folder / "harvest" / (key + ".tris"), "<u4").reshape((-1, 3))
        mesh = create(key, data[:, :3].tolist(), triangles.tolist())
        uv = mesh.uv_layers.new(name="UVMap")
        texcoords = data[triangles.ravel(), 6:8].copy()
        texcoords[:, 1] = 1 - texcoords[:, 1]
        uv.data.foreach_set("uv", texcoords.ravel())
        slots = data[triangles[:, 0], 8].astype(int)
        needed = sorted(set(slots))
        for i in needed:
            mesh.materials.append(layers[i])
        mesh.polygons.foreach_set(
            "material_index", np.asarray([needed.index(k) for k in slots], dtype=np.int32)
        )
        mesh.polygons.foreach_set("use_smooth", np.full(len(slots), True))
        mesh.normals_split_custom_set_from_vertices(data[:, 3:6].tolist())
        meshes[key] = mesh
    fixtures = bpy.data.collections.new("Plant · linked modules")
    scene.collection.children.link(fixtures)
    for item in plan["fixtures"]:
        name = item["name"]
        basis = [control.point(item[k]) / s for k, s in zip(("u", "v", "w"), raw["parts"][name]["size"])]
        obj = control.place(name, fixtures, meshes[name], control.point(item["p"]), *basis)
        obj["assembly"] = item["tag"]
        wear = item["wear"] / 255
        obj.color = (wear, wear, wear, 1)
    return {k: len(m.loop_triangles) for k, m in meshes.items()}


def snow(scene, folder, plan):
    deck = plan["deck"]
    image = bpy.data.images.load(str(folder / "snow-depth.png"), check_existing=True)
    image.colorspace_settings.name = "Non-Color"
    pixels = np.empty(len(image.pixels), dtype=np.float32)
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(deck["rows"], deck["columns"], 4)
    assert np.max(pixels[:, :, 0]) > 0.4 and np.min(pixels[:, :, 0]) > 0
    # Dense only in the foreground. The bump residual carries small tread marks.
    n = 113
    v = np.linspace(0, 1, 257)
    ys = (v + 0.88 * v**3) / 1.88
    xs = np.linspace(0, 1, n)
    i = np.rint((deck["columns"] - 1) * xs).astype(int)
    j = np.rint((deck["rows"] - 1) * ys).astype(int)
    # Low pass before decimation. A single scraped pixel must not bend
    # an entire quad or introduce a false footprint in the distance.
    height = pixels[:, :, 0]
    levels = np.zeros((len(j), len(i)))
    for dx in range(-3, 4):
        for dy in range(-3, 4):
            levels += height[
                np.ix_((j + dy).clip(0, len(height) - 1), (i + dx).clip(0, height.shape[1] - 1))
            ]
    levels *= 0.255 / 49
    pts = [
        (deck["x"] + deck["width"] * x, deck["d"] + deck["length"] * y, float(z))
        for y, row in zip(ys, levels)
        for x, z in zip(xs, row)
    ]
    ids = [k for k in range(n * (len(ys) - 1)) if k % n != n - 1]
    mesh = create("Pressed snow", pts, [(i, i + 1, i + 1 + n, i + n) for i in ids])
    mesh.polygons.foreach_set("use_smooth", np.full(len(ids), True))
    mesh.materials.append(Surface(folder, plan, "Snow / wind slab & prints").snow(True))
    scene.collection.objects.link(bpy.data.objects.new(mesh.name, mesh))
    ridges = plan["caps"]
    edge = create(
        "Snow / exposed sills", [control.point(p) for p in ridges["vertices"]], ridges["triangles"]
    )
    edge.materials.append(Surface(folder, plan, "Snow / cornice").snow())
    edge.polygons.foreach_set("use_smooth", np.full(len(edge.polygons), True))
    scene.collection.objects.link(bpy.data.objects.new(edge.name, edge))
    return {"deck": len(mesh.loop_triangles), "sills": len(edge.loop_triangles)}


def camera(scene, config, frame):
    lens = bpy.data.cameras.new("Relay")
    lens.sensor_fit = "VERTICAL"
    lens.sensor_height = 24
    lens.lens = 12 / math.tan(math.radians(config["fovY"] / 2))
    cam = bpy.data.objects.new("Reference", lens)
    scene.collection.objects.link(cam)
    cam.location = control.point(config["eye"])
    cam.rotation_euler = (
        (control.point(config["target"]) - cam.location).to_track_quat("-Z", "Y").to_euler()
    )
    scene.camera = cam
    scene.render.resolution_x, scene.render.resolution_y = frame["width"], frame["height"]
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                area.spaces.active.region_3d.view_perspective = "CAMERA"
                area.spaces.active.overlay.show_overlays = False


def atmosphere(scene, block):
    control.haze(scene, block)
    volume = next(
        n
        for n in bpy.data.materials["M_IceHaze"].node_tree.nodes
        if n.bl_idname == "ShaderNodeVolumePrincipled"
    )
    # The upper air catches more light than the haze in the ravine.
    tree = bpy.data.materials["M_IceHaze"].node_tree
    height = next(n for n in tree.nodes if n.bl_idname == "ShaderNodeSeparateXYZ")
    level = tree.nodes.new("ShaderNodeMapRange")
    level.location = (-735, -640)
    level.inputs[1].default_value, level.inputs[2].default_value = -10, 30
    # Avoid a legacy MixRGB node in the Cycles 5.2 volume optimiser.
    air = tree.nodes.new("ShaderNodeValToRGB")
    air.color_ramp.elements[0].color = (0.029, 0.112, 0.18, 1)
    air.color_ramp.elements[1].color = (0.046, 0.137, 0.232, 1)
    air.location = (-515, -650)
    tree.links.new(height.outputs["Z"], level.inputs[0])
    tree.links.new(level.outputs[0], air.inputs[0])
    tree.links.new(air.outputs[0], volume.inputs["Emission Color"])
    group = bpy.data.node_groups.new("Frosted lens", "CompositorNodeTree")
    scene.compositing_node_group = group
    group.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    layers = group.nodes.new("CompositorNodeRLayers")
    glare = group.nodes.new("CompositorNodeGlare")
    output = group.nodes.new("NodeGroupOutput")
    layers.location, output.location = (-360, 0), (340, 0)
    glare.inputs["Type"].default_value = "Fog Glow"
    glare.inputs["Threshold"].default_value = 0.96
    glare.inputs["Strength"].default_value = 1.94
    group.links.new(layers.outputs["Image"], glare.inputs["Image"])
    # Preserve the blue sky below the knee. Compress the extra energy
    # from local sources by a smooth rational curve, separately per band.
    split = group.nodes.new("CompositorNodeSeparateColor")
    split.location = (325, 0)
    group.links.new(glare.outputs["Image"], split.inputs[0])
    combine = group.nodes.new("CompositorNodeCombineColor")
    combine.location = (1660, 0)
    output.location = (1940, 0)

    def calculate(op, x, y, col, row):
        node = group.nodes.new("ShaderNodeMath")
        node.location = (518 + col * 176, row)
        node.operation = op
        for i, value in enumerate((x, y)):
            if isinstance(value, float):
                node.inputs[i].default_value = value
            else:
                group.links.new(value, node.inputs[i])
        return node.outputs[0]

    for i, knee in enumerate((0.53, 0.655, 0.79)):
        v = split.outputs[i]
        y = -455 * i
        headroom = 0.992 - knee
        body = calculate("MINIMUM", v, knee, 0, y)
        extra = calculate("SUBTRACT", v, body, 1, y - 170)
        divisor = calculate("ADD", extra, headroom, 2, y - 210)
        lift = calculate("DIVIDE", extra, divisor, 3, y - 170)
        compressed = calculate("MULTIPLY", lift, headroom, 4, y - 160)
        group.links.new(calculate("ADD", body, compressed, 5, y), combine.inputs[i])
    group.links.new(split.outputs[3], combine.inputs[3])
    group.links.new(combine.outputs[0], output.inputs[0])


def wind(scene):
    # A 1/48 s shutter with world-space, camera-visible ice streaks.
    # The lengths follow fall speed and the upwind gust, not pixel size.
    rng = np.random.default_rng(215)
    points, faces, values = [], [], []
    for i in range(980):
        p = Vector((rng.uniform(-16, 12), rng.uniform(1.65, 29), rng.uniform(0.08, 17)))
        if p.x < -7.24 and p.y > 15:
            continue
        v = Vector((-rng.uniform(1.32, 4.32), rng.uniform(-0.7, 1.63), -rng.uniform(2.22, 3.7))) / 48
        width = Vector((-v.z, 0, v.x)).normalized() * rng.uniform(0.002, 0.0072)
        if i < 30:
            # Most wind-driven crystals are sub-pixel. Retain the sparse
            # coarse spindrift just in front of the camera through denoising.
            p *= 0.24
            p.z += 1.65
            p.y += 1.1
            width *= 1.25
        alpha = 0.016 + 0.94 * rng.random() ** 4
        k = len(points)
        points.extend(
            (
                p - width * 0.32,
                p + width * 0.32,
                p + v * 0.5 + width,
                p + v * 0.5 - width,
                p + v - width * 0.34,
                p + v + width * 0.34,
            )
        )
        faces.extend(((k, k + 1, k + 2, k + 3), (k + 3, k + 2, k + 5, k + 4)))
        values.extend([(alpha, alpha, alpha)] * 2)
    data = create("Snow / airborne", points, faces)
    control.pigment(data, "Density", values)
    obj = bpy.data.objects.new(data.name, data)
    scene.collection.objects.link(obj)
    obj.visible_diffuse = obj.visible_glossy = obj.visible_shadow = obj.visible_transmission = (
        obj.visible_volume_scatter
    ) = False
    mat, tree, out = control.material("Snow / shutter")
    tint = tree.nodes.new("ShaderNodeVertexColor")
    tint.layer_name = "Density"
    tint.location = (-720, 160)
    dust = tree.nodes.new("ShaderNodeEmission")
    dust.inputs[0].default_value = (1.22, 1.59, 1.93, 1)
    dust.location = (-450, 0)
    void = tree.nodes.new("ShaderNodeBsdfTransparent")
    void.location = (-450, 160)
    mix = tree.nodes.new("ShaderNodeMixShader")
    mix.location = (-205, 0)
    tree.links.new(tint.outputs[0], mix.inputs[0])
    tree.links.new(void.outputs[0], mix.inputs[1])
    tree.links.new(dust.outputs[0], mix.inputs[2])
    tree.links.new(mix.outputs[0], out.inputs[0])
    data.materials.append(mat)
    return len(data.loop_triangles)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--folder", type=Path, default=sources.CACHE.parent)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--percent", type=int, default=100)
    parser.add_argument("--samples", type=int, default=96)
    parser.add_argument("--save", action="store_true")
    parser.add_argument("--render", action="store_true")
    parser.add_argument(
        "--view",
        choices=["main", "stairs", "plant", "snow", "service", "relay", "outpost"],
        default="main",
    )
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    if not bpy.app.background or bpy.data.filepath:
        raise RuntimeError("Run --factory-startup --disable-autoexec")
    folder = args.folder.resolve()
    target = (args.out or folder / "Polar-Relay-Winter").resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    assert 0 < args.percent <= 200 and args.samples >= 1
    plan = json.loads((folder / "level.json").read_bytes())
    station = json.loads((folder / "station.json").read_bytes())
    raw = json.loads((folder / "harvest/harvest.json").read_bytes())
    assert plan["station"] == digest(folder / "station.json")
    assert plan["maps"]["snow"] == digest(folder / "snow-depth.png")
    assert plan["maps"]["exposure"] == digest(folder / "exposure.png")
    runtime = sources.ASSETS / "level"
    for file, expected in plan["hashes"].items():
        assert digest(runtime / file) == expected, file
    packed = json.loads((runtime / "hardware.json").read_bytes())["parts"]
    assert set(packed) == set(raw["parts"])
    for key, part in raw["parts"].items():
        assert all(packed[key][k] == v for k, v in part.items()), key
        assert digest(folder / "harvest" / (key + ".verts")) == part["vertices"], key
        assert digest(folder / "harvest" / (key + ".tris")) == part["indices"], key
    finishes = json.loads((runtime / "materials.json").read_bytes())["finishes"]["layers"]
    assert len(raw["materials"]) == len(finishes)
    for i, m in enumerate(raw["materials"]):
        assert all(finishes[i][k] == v for k, v in m.items()), m["name"]
    print(sources.verify(folder / "sources"), flush=True)
    aircon_source.check(folder / "sources/exterior_aircon_unit")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.world = bpy.data.worlds.new("Overcast")
    if not scene.world.node_tree:
        scene.world.use_nodes = True
    sky = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    sky.inputs["Color"].default_value = (*plan["environment"], 1)
    station["lights"] = plan["lights"]
    block = structure(scene, folder, plan, station)
    library = hardware(scene, folder, plan, raw)
    snow_stats = snow(scene, folder, plan)
    snow_stats["air"] = wind(scene)
    atmosphere(scene, block)
    view = station["camera"] if args.view == "main" else plan["views"][args.view]
    camera(scene, view, station["frame"])
    # Camera switching also works offline in the packed edit scene.
    if args.save and args.view == "main":
        reference = scene.camera
        for i, (label, config) in enumerate(plan["views"].items(), 1):
            camera(scene, config, station["frame"])
            extra = scene.camera
            extra.name = "Camera / " + label
            marker = scene.timeline_markers.new(label, frame=10 * i + 1)
            marker.camera = extra
        scene.camera = reference
        scene.timeline_markers.new("Reference", frame=1).camera = reference
        scene.frame_end = len(plan["views"]) * 10 + 1
        scene.frame_set(1)
    scene.render.resolution_percentage = args.percent
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = args.samples
    scene.cycles.max_bounces = 6
    scene.cycles.volume_bounces = 1
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.seed = 7
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.exposure = 0
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.filepath = str(target.with_suffix(".png"))
    bpy.context.view_layer.update()
    bpy.ops.outliner.orphans_purge(do_recursive=True)
    objects = [obj for obj in scene.objects if obj.type == "MESH"]
    references = Counter(obj.data.name for obj in objects)
    print(
        "LINKED",
        len(objects),
        len(references),
        "source",
        sum(library.values()),
        "snow",
        snow_stats,
        flush=True,
    )
    assert all(references[k] == v for k, v in Counter(f["name"] for f in plan["fixtures"]).items())
    if args.save:
        bpy.ops.file.pack_all()
        assert all(im.packed_file for im in bpy.data.images if im.source == "FILE" and im.users)
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=str(target.with_suffix(".blend")), copy=True, compress=True)
    if args.render:
        bpy.ops.render.render(write_still=True)
        meta = dict(
            blender=bpy.app.version_string,
            view=args.view,
            samples=args.samples,
            percent=args.percent,
            scene=digest(folder / "level.json"),
            png=digest(target.with_suffix(".png")),
            meshes=references,
            triangles=library,
            snow=snow_stats,
            scripts={
                k: digest(Path(__file__).with_name(k))
                for k in ("cycles.py", "materials.py", "harvest.py")
            },
        )
        target.with_suffix(".json").write_text(json.dumps(meta, indent=2) + "\n")


if __name__ == "__main__":
    main()
