"""Orthographic Cycles bakes of the painted sheet metal, before lighting.

The same box-projection matrices drive Blender UVs, WebGL and CPU hits.
The fan, louvres and cables are real geometry, never printed on the casing.
"""

from pathlib import Path
from tempfile import TemporaryDirectory
import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector

# Tile layout in a 512 x 256 sheet. V runs from bottom to top, as in Blender.
# The two finishes occupy consecutive vertical halves of each atlas.
SIZE = 512
VIEWS = (
    ((0, -1, 0), (4, 4, 300, 196)),
    ((1, 0, 0), (312, 4, 88, 196)),
    ((-1, 0, 0), (408, 4, 88, 196)),
    ((0, 0, 1), (4, 208, 172, 44)),
    ((0, 0, -1), (184, 208, 172, 44)),
    ((0, 1, 0), (364, 208, 144, 44)),
)
LOW = Vector((-0.377, -0.115, 0.114))
HIGH = Vector((0.377, 0.103, 0.608))
# The unused opening behind the spinning fan holds the two support webs.
BRACKET = ((1, 0, 0), (68, 88, 100, 28), Vector((0.239, -0.158, 0)), Vector((0.275, 0.201, 0.097)))
UPRIGHT = ((1, 0, 0), (177, 57, 10, 92), Vector((0.239, 0.17, 0)), Vector((0.278, 0.205, 0.358)))
TILES = [(*view, LOW, HIGH) for view in VIEWS] + [BRACKET, UPRIGHT]


def basis(direction):
    front = Vector(direction)
    up = Vector((0, 0, 1)) if not front.z else Vector((0, front.z, 0))
    return up.cross(front), up, front


def projection(model):
    views = []
    for direction, (x, y, w, h), low, high in TILES:
        u, v, _ = basis(direction)

        def affine(axis, offset, length):
            scale = length / abs(axis.dot(high - low))
            return [
                *(axis * (scale / SIZE)),
                (offset + length * 0.5 - ((low + high) * 0.5).dot(axis) * scale) / SIZE,
            ]

        views.append([affine(u, x, w), affine(v, y, h)])
    directions = [Vector(d) for d, _ in VIEWS]
    slots = []
    for a, b, c, mat in model["triangles"]:
        if model["materials"][mat] != "casing":
            slots.append(0)
            continue
        p, q, r = (Vector(model["vertices"][i]) for i in (a, b, c))
        normal = (q - p).cross(r - p)
        if min(p.y, q.y, r.y) > 0.16:
            slots.append(len(TILES))
        elif max(p.z, q.z, r.z) < 0.11:
            slots.append(len(TILES) - 1)
        elif min(p.x, q.x, r.x) >= 0.373:
            slots.append(2)
        else:
            slots.append(1 + max(range(len(directions)), key=lambda i: normal.dot(directions[i])))
    # The remaining triangles only use untextured hardware finishes.
    while slots and not slots[-1]:
        slots.pop()
    model.update(views=views, projections=slots)


def mask_mesh(obj, parts, keys):
    # The backing coil is visible through the original side vents.
    keep = {i for key in keys for i in parts[key][1]}
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.index not in keep], context="FACES")
    bm.to_mesh(obj.data)
    bm.free()
    obj.location = (0, 0, 0)


def unlit(material):
    tree = material.node_tree
    node, link = tree.nodes.new, tree.links.new
    surface = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    output = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL")

    def source(name):
        return surface.inputs[name].links[0].from_socket

    light = node("ShaderNodeEmission")
    mix = node("ShaderNodeMixShader")
    link(node("ShaderNodeBsdfTransparent").outputs[0], mix.inputs[1])
    link(light.outputs[0], mix.inputs[2])
    link(mix.outputs[0], output.inputs["Surface"])
    if surface.inputs["Alpha"].is_linked:
        link(source("Alpha"), mix.inputs[0])
    else:
        mix.inputs[0].default_value = 1
    data = node("ShaderNodeCombineXYZ")
    link(source("Roughness"), data.inputs[0])
    link(source("Metallic"), data.inputs[1])
    axes = []
    normals = node("ShaderNodeCombineXYZ")
    for i in range(2):
        dot = node("ShaderNodeVectorMath")
        dot.operation = "DOT_PRODUCT"
        link(source("Normal"), dot.inputs[0])
        axes.append(dot.inputs[1])
        encode = node("ShaderNodeMath")
        encode.operation = "MULTIPLY_ADD"
        link(dot.outputs["Value"], encode.inputs[0])
        encode.inputs[1].default_value = 0.5
        encode.inputs[2].default_value = 0.5
        link(encode.outputs[0], normals.inputs[i])

    def channel(index, u, v):
        axes[0].default_value, axes[1].default_value = u, v
        link([source("Base Color"), normals.outputs[0], data.outputs[0]][index], light.inputs[0])

    return channel


def render(scene, output):
    scene.render.filepath = str(output)
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(str(output), check_existing=False)
    try:
        w, h = image.size
        data = np.empty(w * h * 4, dtype=np.float32)
        image.pixels.foreach_get(data)
        data = data.reshape(h, w, 4)
        # EXR stores premultiplied coverage. A real aperture carries no paint.
        alpha = data[:, :, 3:]
        data[:, :, :3] /= np.maximum(alpha, 1e-6)
        return data
    finally:
        bpy.data.images.remove(image)


def write_atlas(path, data):
    h, w, c = data.shape
    assert c == 4 and np.isfinite(data).all()
    image = bpy.data.images.new(path.stem, width=w, height=h, alpha=True)
    image.colorspace_settings.name = "Non-Color"
    image.alpha_mode = "CHANNEL_PACKED"
    image.pixels.foreach_set(np.clip(data, 0, 1).astype(np.float32).ravel())
    image.file_format = "PNG"
    image.filepath_raw = str(path)
    image.save()
    bpy.data.images.remove(image)


def bake(objects, parts, directory, scale=1):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 16
    scene.cycles.use_denoising = False
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.seed = 7
    scene.render.film_transparent = True
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "OPEN_EXR"
    scene.render.image_settings.color_depth = "32"
    scene.render.image_settings.color_mode = "RGBA"
    camera = bpy.data.cameras.new("Bake")
    camera.type = "ORTHO"
    camera.sensor_fit = "HORIZONTAL"
    scene.camera = bpy.data.objects.new("Bake", camera)
    scene.collection.objects.link(scene.camera)
    size = SIZE * scale
    color = np.ones((size, size, 4), dtype=np.float32)
    surface = np.full_like(color, [0.5, 0.5, 0.65, 0])
    with TemporaryDirectory() as tmp:
        for layer, obj in enumerate(objects):
            for other in objects:
                other.hide_render = other != obj
            support = obj.copy()
            support.data = obj.data.copy()
            scene.collection.objects.link(support)
            mask_mesh(support, parts, (7, 8, 12, *range(74, 86)))
            mask_mesh(obj, parts, (0, 2, 3, 4, 5, 6, *range(65, 73), *range(98, 113)))
            channels = [unlit(mat) for mat in obj.data.materials]
            for direction, (x, y, w, h), low, high in TILES:
                u, v, n = basis(direction)
                scene.camera.matrix_world = Matrix((u, v, n)).transposed().to_4x4()
                obj.hide_render = low != LOW
                support.hide_render = not obj.hide_render
                scene.camera.location = (low + high) * 0.5 + n * 2
                camera.ortho_scale = abs(u.dot(high - low))
                scene.render.resolution_x = w * scale
                scene.render.resolution_y = h * scale
                scene.render.pixel_aspect_x = 1
                scene.render.pixel_aspect_y = 1
                ratio = abs(v.dot(high - low)) * w / (camera.ortho_scale * h)
                scene.render.pixel_aspect_y = max(1, ratio)
                scene.render.pixel_aspect_x = max(1, 1 / ratio)
                passes = []
                for index in range(3):
                    for channel in channels:
                        channel(index, u, v)
                    passes.append(render(scene, Path(tmp) / "tile.exr"))
                rgb, normal, masks = passes
                empty = rgb[:, :, 3] < 0.05
                rgb[empty] = [0.025, 0.03, 0.035, 1]
                normal[empty] = [0.5, 0.5, 0, 1]
                masks[empty] = [0.74, 0, 0, 1]
                # Convert only base colour to sRGB. Pack tangent normal XY,
                # roughness and metallic in separate linear channels.
                values = np.maximum(rgb[:, :, :3], 0)
                rgb[:, :, :3] = np.where(
                    values < 0.0031308, values * 12.92, 1.055 * values ** (1 / 2.4) - 0.055
                )
                rgb[:, :, 3] = 1
                normal[:, :, 2:] = masks[:, :, :2]
                pad = 4 * scale
                row = (y - 4) * scale + layer * size // 2
                col = (x - 4) * scale
                for dest, tile in ((color, rgb), (surface, normal)):
                    dest[row : row + h * scale + 2 * pad, col : col + w * scale + 2 * pad] = np.pad(
                        tile, ((pad, pad), (pad, pad), (0, 0)), mode="edge"
                    )
            support.hide_render = True
    write_atlas(directory / "aircon-color.png", color)
    write_atlas(directory / "aircon-surface.png", surface)
