"""Open the compact Everlight station in Blender for an optional Cycles review.

No dependency on the reference photograph. Run in a clean background process.
The extra frost, volume and roughness here are look development for R4.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import aircon_material


def point(p):
    return Vector((p[0], -p[2], p[1]))


def pigment(data, key, colors):
    attr = data.color_attributes.new(name=key, type="FLOAT_COLOR", domain="CORNER")
    for face, color in zip(data.polygons, colors, strict=True):
        for i in face.loop_indices:
            attr.data[i].color = (*color, 1) if len(color) == 3 else color


def material(name):
    mat = bpy.data.materials.new(name)
    if not mat.node_tree:
        mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    return mat, tree, tree.nodes.new("ShaderNodeOutputMaterial")


def noise(tree, pos, scale, detail, x, y):
    node = tree.nodes.new("ShaderNodeTexNoise")
    node.location = (x, y)
    node.inputs["Scale"].default_value = scale
    node.inputs["Detail"].default_value = detail
    node.inputs["Roughness"].default_value = .64
    tree.links.new(pos, node.inputs["Vector"])
    return node.outputs["Fac"]


def finish(snow=False):
    mat, tree, out = material("M_PackedSnow" if snow else "M_Station")
    node, link = tree.nodes.new, tree.links.new
    out.location = (620, 0)
    surface = node("ShaderNodeBsdfPrincipled")
    surface.location = (280, 0)
    position = node("ShaderNodeNewGeometry")
    position.location = (-1300, 0)
    pos = position.outputs["Position"]
    axis = node("ShaderNodeVectorMath")
    axis.operation = "MULTIPLY"
    axis.location = (-1080, 320)
    link(pos, axis.inputs[0])
    axis.inputs[1].default_value = (1, .20, 1) if snow else (1, 1, .35)
    weather = noise(tree, axis.outputs[0], 6.3 if snow else 2.3, 6, -840, 340)
    grain = noise(tree, pos, 67 if snow else 39, 3, -840, -110)
    ramp = node("ShaderNodeValToRGB")
    ramp.location = (-530, 430)
    e = ramp.color_ramp.elements
    e[0].position, e[1].position = (.317, .445) if snow else (.32, .71)
    e[0].color = (.06, .123, .175, 1) if snow else (.53, .58, .66, 1)
    e[1].color = (.82, .875, .9, 1) if snow else (1, 1, 1, 1)
    link(weather, ramp.inputs[0])
    color = ramp.outputs[0]
    normal = None
    if not snow:
        tint = node("ShaderNodeVertexColor")
        tint.layer_name = "Pigment"
        tint.location = (-760, 770)
        obj = node("ShaderNodeObjectInfo")
        obj.location = (-760, 1030)
        for i, value in enumerate((tint.outputs["Color"], obj.outputs["Color"])):
            mix = node("ShaderNodeMixRGB")
            mix.blend_type = "MULTIPLY"
            mix.inputs[0].default_value = 1
            mix.location = (-260+i*220, 460)
            link(value, mix.inputs[1])
            link(color, mix.inputs[2])
            color = mix.outputs[0]
        # One shared paint shader. Kit parts carry bare zinc in corner
        # alpha, while stock shapes get it from the instance.
        metal = node("ShaderNodeAttribute")
        metal.attribute_type = "OBJECT"
        metal.attribute_name = "metal"
        metal.location = (-760, 1320)
        exposed = node("ShaderNodeMath")
        exposed.operation = "MAXIMUM"
        exposed.location = (-470, 1190)
        link(metal.outputs["Fac"], exposed.inputs[0])
        link(tint.outputs["Alpha"], exposed.inputs[1])
        # Broken frost sits on upward-facing lips. Keep the silhouettes
        # and shared buffers intact, including the thin rail sections.
        up = node("ShaderNodeSeparateXYZ")
        up.location = (-1040, 830)
        link(position.outputs["Normal"], up.inputs[0])
        mask = node("ShaderNodeMapRange")
        mask.location = (-520, 820)
        for i, v in enumerate((.37, .65, 0, .89)):
            mask.inputs[i+1].default_value = v
        link(weather, mask.inputs[0])
        cover = node("ShaderNodeMath")
        cover.location = (-260, 850)
        cover.operation = "MULTIPLY"
        cover.use_clamp = True
        link(up.outputs["Z"], cover.inputs[0])
        link(mask.outputs[0], cover.inputs[1])
        frost = node("ShaderNodeMixRGB")
        frost.location = (20, 790)
        frost.inputs[2].default_value = (.76, .86, .92, 1)
        link(cover.outputs[0], frost.inputs[0])
        link(color, frost.inputs[1])
        color = frost.outputs[0]
        bare = node("ShaderNodeMath")
        bare.operation = "SUBTRACT"
        bare.use_clamp = True
        bare.location = (15, 1140)
        link(exposed.outputs[0], bare.inputs[0])
        link(cover.outputs[0], bare.inputs[1])
        link(bare.outputs[0], surface.inputs["Metallic"])
        bevel = node("ShaderNodeBevel")
        bevel.samples = 3
        bevel.location = (-710, -535)
        bevel.inputs["Radius"].default_value = .0065
        normal = bevel.outputs["Normal"]
    link(color, surface.inputs["Base Color"])
    rough = node("ShaderNodeMapRange")
    rough.location = (-480, -120)
    rough.inputs["To Min"].default_value = .49 if snow else .18
    rough.inputs["To Max"].default_value = .93 if snow else .81
    link(grain, rough.inputs["Value"])
    link(rough.outputs[0], surface.inputs["Roughness"])
    for i, (fac, distance) in enumerate(((weather, .024 if snow else .0022), (grain, .0027 if snow else .0009))):
        bump = node("ShaderNodeBump")
        bump.location = (-450+i*260, -470)
        bump.inputs["Strength"].default_value = .63 if snow else .38
        bump.inputs["Distance"].default_value = distance
        link(fac, bump.inputs["Height"])
        if normal:
            link(normal, bump.inputs["Normal"])
        normal = bump.outputs["Normal"]
    link(normal, surface.inputs["Normal"])
    link(surface.outputs[0], out.inputs["Surface"])
    return mat


def emissive():
    mat, tree, out = material("M_Emitters")
    node, link = tree.nodes.new, tree.links.new
    light = node("ShaderNodeEmission")
    tint = node("ShaderNodeVertexColor")
    tint.layer_name, tint.location = "Le", (-710, 200)
    light.location = (-270, 200)
    link(tint.outputs[0], light.inputs[0])
    geometry = node("ShaderNodeNewGeometry")
    geometry.location = (-740, -70)
    front = node("ShaderNodeMath")
    front.operation = "SUBTRACT"
    front.inputs[0].default_value = 1
    front.location = (-460, -30)
    link(geometry.outputs["Backfacing"], front.inputs[1])
    link(front.outputs[0], light.inputs["Strength"])
    link(light.outputs[0], out.inputs["Surface"])
    return mat


def mesh(name, vertices, faces, colors, paint):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    assert not data.validate()
    data.materials.append(paint)
    pigment(data, "Pigment", colors)
    return data


def place(name, collection, data, origin, u, v, w):
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj.matrix_world = Matrix((u, v, w)).transposed().to_4x4()
    obj.location = origin
    return obj


def haze(scene, block):
    # Bounded volume reuses the unit block. Nothing is attached to the camera.
    mat, tree, out = material("M_IceHaze")
    volume = tree.nodes.new("ShaderNodeVolumePrincipled")
    volume.location = (-320, 0)
    volume.inputs["Color"].default_value = (.947, .969, .992, 1)
    position = tree.nodes.new("ShaderNodeNewGeometry")
    position.location = (-1160, -80)
    xyz = tree.nodes.new("ShaderNodeSeparateXYZ")
    xyz.location = (-945, -80)
    tree.links.new(position.outputs["Position"], xyz.inputs[0])
    distance = tree.nodes.new("ShaderNodeMapRange")
    distance.location = (-760, -60)
    for i, v in enumerate((8, 57, .0025, .041)):
        distance.inputs[i+1].default_value = v
    tree.links.new(xyz.outputs["Y"], distance.inputs[0])
    bank = tree.nodes.new("ShaderNodeMapRange")
    bank.location = (-760, -350)
    for i, v in enumerate((-31, -13, .113, 0)):
        bank.inputs[i+1].default_value = v
    tree.links.new(xyz.outputs["Z"], bank.inputs[0])
    density = tree.nodes.new("ShaderNodeMath")
    density.operation = "ADD"
    density.location = (-510, -320)
    tree.links.new(distance.outputs[0], density.inputs[0])
    tree.links.new(bank.outputs[0], density.inputs[1])
    tree.links.new(density.outputs[0],volume.inputs["Density"])
    # The background is constant. Use a cool in-scattering fill to keep
    # the bounded study volume bright even with only one volume bounce.
    volume.inputs["Emission Color"].default_value = (.029, .137, .227, 1)
    tree.links.new(density.outputs[0], volume.inputs["Emission Strength"])
    volume.inputs["Anisotropy"].default_value = .08
    tree.links.new(volume.outputs[0], out.inputs["Volume"])
    obj = place("Air", scene.collection, block, (-65, -2, -60), (168,0,0), (0,90,0), (0,0,149))
    obj.material_slots[0].link = "OBJECT"
    obj.material_slots[0].material = mat
    obj.display_type = "WIRE"


def assemble(scene, source):
    paint, snow, lamp = finish(), finish(True), emissive()
    swatches = source["materials"]
    templates = {}
    def finish_rgba(face):
        i = face["material"]
        return (*swatches[i], float(source["finishes"][i] == "zinc"))

    for name, model in source["meshes"].items():
        faces = [f["indices"] for f in model["triangles"]]
        colors = [finish_rgba(f) if name not in ("Block", "Cylinder") else (1,1,1,0)
                  for f in model["triangles"]]
        templates[name] = mesh(name, model["vertices"], faces, colors, paint)
        if name == "Exchanger":
            for file in ("aircon.json", "aircon-color.png", "aircon-surface.png"):
                actual = hashlib.sha256((aircon_material.ASSETS / file).read_bytes()).hexdigest()
                if source["coatings"][file] != actual:
                    raise ValueError(f"Stale condenser asset: {file}")
            aircon_material.apply(templates[name])
    groups = {}
    for entry in source["placements"]:
        name = entry["tag"]
        if name not in groups:
            groups[name] = bpy.data.collections.new(name)
            scene.collection.children.link(groups[name])
        obj = place(name, groups[name], templates[entry["model"]],
                    *(point(entry[k]) for k in ("p", "u", "v", "w")))
        if entry["model"] == "Exchanger":
            weight = entry["wear"] / 255
            obj.color = (weight,weight,weight,1)
        i = entry["material"]
        if i >= 0:
            obj.color = (*swatches[i], 1)
            obj["metal"] = float(source["finishes"][i] == "zinc")
            if source["finishes"][i] == "snow":
                obj.material_slots[0].link = "OBJECT"
                obj.material_slots[0].material = snow
    vertices = [point(p) for p in source["vertices"]]
    faces = [f["indices"] for f in source["triangles"]]
    colors = [finish_rgba(f) for f in source["triangles"]]
    emission = [(0,0,0)]*len(faces)
    for light in source["lights"]:
        a, u, v = (point(light[k]) for k in ("corner", "u", "v"))
        i = len(vertices)
        vertices.extend([a,a+u,a+u+v,a+v])
        faces.append((i,i+1,i+2,i+3))
        colors.append((0,0,0,0))
        emission.append(light["radiance"])
    shell = mesh("Shell", vertices, faces, colors, paint)
    shell.materials.append(lamp)
    pigment(shell,"Le",emission)
    for f in shell.polygons:
        if f.index >= len(source["triangles"]):
            f.material_index = 1
    scene.collection.objects.link(bpy.data.objects.new("Shell",shell))
    return templates["Block"]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--station", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--samples", type=int, default=64)
    parser.add_argument("--percent", type=int, default=100)
    parser.add_argument("--render", action="store_true")
    parser.add_argument("--clear", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:])
    if not bpy.app.background or bpy.data.filepath:
        raise RuntimeError("Run with -b --factory-startup in a fresh Blender process")
    source = json.loads(args.station.read_bytes())
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.world = bpy.data.worlds.new("Overcast")
    if not scene.world.node_tree:
        scene.world.use_nodes = True
    sky = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    sky.inputs["Color"].default_value = (*source["environment"],1)
    block = assemble(scene, source)
    mounts = aircon_material.verify_mounts(scene)
    print("Condenser mounts", mounts, flush=True)
    if not args.clear:
        haze(scene,block)
    camera = source["camera"]
    lens = bpy.data.cameras.new("Polar Relay")
    lens.sensor_fit = "VERTICAL"
    lens.sensor_height = 24
    lens.lens = 12 / math.tan(math.radians(camera["fovY"]/2))
    cam = bpy.data.objects.new("Reference",lens)
    scene.collection.objects.link(cam)
    cam.location = point(camera["eye"])
    cam.rotation_euler = (point(camera["target"])-cam.location).to_track_quat("-Z","Y").to_euler()
    scene.camera = cam
    render = scene.render
    render.resolution_x,render.resolution_y = source["frame"]["width"],source["frame"]["height"]
    render.resolution_percentage = args.percent
    render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = args.samples
    scene.cycles.max_bounces = 6
    scene.cycles.volume_bounces = 1
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.seed = 7
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.exposure = .10
    if not args.clear:
        group = bpy.data.node_groups.new("Lamp diffusion", "CompositorNodeTree")
        scene.compositing_node_group = group
        group.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
        layers = group.nodes.new("CompositorNodeRLayers")
        glare = group.nodes.new("CompositorNodeGlare")
        output = group.nodes.new("NodeGroupOutput")
        layers.location, output.location = (-360, 0), (340, 0)
        glare.inputs["Type"].default_value = "Fog Glow"
        glare.inputs["Threshold"].default_value = 1.5
        glare.inputs["Strength"].default_value = .29
        group.links.new(layers.outputs["Image"],glare.inputs["Image"])
        group.links.new(glare.outputs["Image"],output.inputs[0])
    bpy.context.view_layer.update()
    assert len(bpy.data.meshes)==len(source["meshes"])+1
    from bpy_extras.object_utils import world_to_camera_view
    target = world_to_camera_view(scene,cam,point(camera["target"]))
    assert abs(target.x-.5)<1e-5 and abs(target.y-.5)<1e-5
    # Independently check the vanishing point in Blender's camera model.
    vp = world_to_camera_view(scene,cam,cam.location+Vector((0,100,0)))
    frame = [vp.x*render.resolution_x,(1-vp.y)*render.resolution_y]
    print("Camera VP", frame, flush=True)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type=="VIEW_3D":
                area.spaces.active.region_3d.view_perspective = "CAMERA"
                area.spaces.active.overlay.show_overlays = False
    print("Meshes, objects, materials:",len(bpy.data.meshes),len(scene.objects),len(bpy.data.materials))
    args.out.parent.mkdir(parents=True,exist_ok=True)
    render.filepath = str(args.out.resolve().with_suffix(".png"))
    render.image_settings.file_format = "PNG"
    assert bpy.ops.wm.save_as_mainfile(filepath=str(args.out.resolve().with_suffix(".blend")),copy=True)=={"FINISHED"}
    if args.render:
        assert bpy.ops.render.render(write_still=True)=={"FINISHED"}
        digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
        metadata = dict(blender=bpy.app.version_string, build=bpy.app.build_hash.decode(),
                        script=digest(Path(__file__)), coating=digest(Path(aircon_material.__file__)),
                        scene=digest(args.station), mounts=mounts,
                        png=digest(args.out.with_suffix(".png")), meshes=len(bpy.data.meshes),
                        samples=args.samples, percent=args.percent, vanishingPoint=frame,
                        haze=not args.clear, denoise=scene.cycles.use_denoising)
        args.out.with_suffix(".json").write_text(json.dumps(metadata,indent=2)+"\n")


if __name__ == "__main__":
    main()
