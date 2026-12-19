"""Independent Cycles implementation of the 4 m walkway. Run with --factory-startup -b."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import sys
import time

import bpy
from mathutils import Vector

# None of the meshes, transforms or materials are imported from the tracer.
def point(x, y, z):
    return (x, -z, y)


def material(name, rgb, lamp=False):
    mat = bpy.data.materials.new(name)
    if not mat.node_tree:
        mat.use_nodes = True
    nodes = mat.node_tree.nodes
    nodes.clear()
    link = mat.node_tree.links.new
    output = nodes.new("ShaderNodeOutputMaterial")
    diffuse = nodes.new("ShaderNodeBsdfDiffuse")
    diffuse.inputs["Roughness"].default_value = 0
    diffuse.inputs["Color"].default_value = (*rgb, 1)
    surface = diffuse.outputs[0]
    if lamp:
        # Opaque black back, untextured emission radiance on the front face.
        emission = nodes.new("ShaderNodeEmission")
        emission.inputs["Strength"].default_value = 14
        emission.inputs["Color"].default_value = (1, 10/14, 6.5/14, 1)
        mix = nodes.new("ShaderNodeMixShader")
        link(nodes.new("ShaderNodeNewGeometry").outputs["Backfacing"], mix.inputs[0])
        link(emission.outputs[0], mix.inputs[1])
        link(surface, mix.inputs[2])
        surface = mix.outputs[0]
    link(surface, output.inputs["Surface"])
    return mat


def mesh(name, mat, vertices, faces=((0, 1, 2, 3),)):
    data = bpy.data.meshes.new(name)
    data.from_pydata([point(*v) for v in vertices], [], faces)
    data.materials.append(mat)
    data.update()
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)


def beam(name, centre, size, omit):
    # Omit internal contact faces. Width, height and length in metres.
    x, y, z = centre
    a, b, c = (d / 2 for d in size)
    verts = [(x+i*a, y+j*b, z+k*c) for k in (-1, 1) for j in (-1, 1) for i in (-1, 1)]
    sides = {"left": (0, 4, 6, 2), "right": (1, 3, 7, 5),
             "bottom": (0, 1, 5, 4), "top": (2, 6, 7, 3),
             "far": (0, 2, 3, 1), "near": (4, 5, 7, 6)}
    mesh(name, steel, verts, [face for key, face in sides.items() if key not in omit])


parser = argparse.ArgumentParser()
parser.add_argument("--out", type=Path, required=True)
parser.add_argument("--spp", type=int, default=1024)
parser.add_argument("--seeds", type=int, nargs="+", default=[107, 211, 317, 421, 523, 631, 733, 839])
args = parser.parse_args(sys.argv[sys.argv.index("--")+1:])
out = args.out.resolve()
out.mkdir(exist_ok=True, parents=True)
scene = bpy.data.scenes.new("Walkway")
bpy.context.window.scene = scene
scene.unit_settings.system = "METRIC"
scene.world = bpy.data.worlds.new("Black sky")
scene.world.color = (0, 0, 0)
if scene.world.node_tree:
    for node in scene.world.node_tree.nodes:
        if node.type == "BACKGROUND":
            node.inputs["Strength"].default_value = 0
floor = material("Snow proxy", (0.8,)*3)
wall = material("Wall", (0.52,)*3)
steel = material("Rail", (0.17, 0.19, 0.22))
lamp = material("Work light", (0, 0, 0), True)
mesh("Floor", floor, [(-2, 0, -6), (-2, 0, 5), (2, 0, 5), (2, 0, -6)])
mesh("Left", wall, [(-2, 0, -6), (-2, 4, -6), (-2, 4, 5), (-2, 0, 5)])
mesh("End", wall, [(-2, 4, -6), (-2, 0, -6), (2, 0, -6), (2, 4, -6)])
mesh("Emitter", lamp, [(-2, 2.26, 0.65), (-2, 2.26, -0.95),
                       (-1.52, 2.62, -0.95), (-1.52, 2.62, 0.65)])
beam("Shelf", (-1.74, 0.79, -0.5), (0.52, 0.06, 11), {"left", "far"})
beam("Near post", (1.81, 0.525, 1.45), (0.1, 1.05, 0.1), {"bottom", "top"})
beam("Far post", (1.81, 0.525, -3.7), (0.1, 1.05, 0.1), {"bottom", "top"})
beam("Handrail", (1.81, 1.09, -1.125), (0.14, 0.08, 5.35), set())
beam("Crossbar", (1.81, 0.52, -1.125), (0.06, 0.06, 5.05), {"near", "far"})

lens = bpy.data.cameras.new("Pinhole")
lens.sensor_fit = "VERTICAL"
lens.sensor_height = 24
lens.lens = 12 / math.tan(math.radians(47/2))
cam = bpy.data.objects.new("Camera", lens)
scene.collection.objects.link(cam)
cam.location = point(1, 1.48, 4.2)
cam.rotation_euler = (Vector(point(-0.54, 1.04, -1.5))-cam.location).to_track_quat("-Z", "Y").to_euler()
scene.camera = cam

render = scene.render
render.engine = "CYCLES"
render.resolution_x, render.resolution_y = 320, 180
render.resolution_percentage = 100
render.image_settings.file_format = "OPEN_EXR"
render.image_settings.color_mode = "RGB"
render.image_settings.color_depth = "32"
render.image_settings.exr_codec = "ZIP"
render.use_persistent_data = True
cycles = scene.cycles
cycles.device = "CPU"
cycles.samples = args.spp
cycles.pixel_filter_type = "BOX"
cycles.filter_width = 1
cycles.max_bounces = cycles.diffuse_bounces = 64
cycles.min_light_bounces = 3
cycles.use_denoising = cycles.use_adaptive_sampling = False
cycles.sample_clamp_direct = cycles.sample_clamp_indirect = 0
cycles.light_sampling_threshold = 0
cycles.use_animated_seed = False
bpy.context.view_layer.update()
settings = {k: getattr(cycles, k) for k in (
    "samples", "device", "pixel_filter_type", "filter_width", "max_bounces", "diffuse_bounces",
    "min_light_bounces", "use_denoising", "use_adaptive_sampling", "sample_clamp_direct",
    "sample_clamp_indirect", "light_sampling_threshold", "sampling_pattern")}
info = dict(blender=bpy.app.version_string, build=bpy.app.build_hash.decode(),
            source=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
            width=render.resolution_x, height=render.resolution_y, settings=settings,
            meshes={o.name: len(o.data.loop_triangles) for o in scene.objects if o.type=="MESH"},
            runs=[])
for seed in args.seeds:
    cycles.seed = seed
    path = out / f"walkway-{seed}.exr"
    render.filepath = str(path)
    start = time.monotonic()
    if bpy.ops.render.render(write_still=True, scene=scene.name) != {"FINISHED"}:
        raise RuntimeError("Cycles render failed")
    info["runs"].append(dict(seed=seed, file=path.name, seconds=time.monotonic()-start,
                             sha256=hashlib.sha256(path.read_bytes()).hexdigest()))
    (out / "cycles.json").write_text(json.dumps(info, indent=2)+"\n")
    print("Cycles", seed, path, flush=True)
