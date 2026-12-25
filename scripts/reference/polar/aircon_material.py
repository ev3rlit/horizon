"""Single Cycles material for the two baked finishes and the exposed hardware."""

import json
from pathlib import Path
import bpy
from mathutils import Vector

ASSETS = Path(__file__).resolve().parents[3] / "examples/studio/assets/polar-relay"


def coating(directory):
    mat = bpy.data.materials.new("M_Exchanger")
    if not mat.node_tree:
        mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    link = tree.links.new

    def create(kind, x, y):
        node = tree.nodes.new("ShaderNode" + kind)
        node.location = (x, y)
        return node

    output = create("OutputMaterial", 1420, 0)
    bsdf = create("BsdfPrincipled", 1020, 0)
    link(bsdf.outputs[0], output.inputs["Surface"])
    tint = create("VertexColor", -250, 680)
    tint.layer_name = "Pigment"
    mask = create("Attribute", -340, 970)
    mask.attribute_name = "Coated"
    info = create("ObjectInfo", -1610, 680)
    wear = create("SeparateXYZ", -1390, 680)
    link(info.outputs["Color"], wear.inputs[0])
    uv = create("UVMap", -1790, 0)
    uv.uv_map = "Casing"
    offset = create("VectorMath", -1570, -340)
    offset.operation = "ADD"
    offset.inputs[1].default_value = (0, 0.5, 0)
    link(uv.outputs[0], offset.inputs[0])

    def mix(fac, a, b, x, y):
        node = create("MixRGB", x, y)
        for i, value in enumerate((fac, a, b)):
            if hasattr(value, "node"):
                link(value, node.inputs[i])
            else:
                node.inputs[i].default_value = value
        return node.outputs[0]

    def atlas(name, y):
        tex = bpy.data.images.load(str(directory / ("aircon-" + name + ".png")), check_existing=True)
        if name == "surface":
            tex.colorspace_settings.name = "Non-Color"
            tex.alpha_mode = "CHANNEL_PACKED"
        tex.pack()
        nodes = []
        for i, coords in enumerate((uv, offset)):
            node = create("TexImage", -1120, y - i * 330)
            node.image = tex
            node.extension = "EXTEND"
            link(coords.outputs[0], node.inputs[0])
            nodes.append(node)
        return mix(wear.outputs[0], nodes[0].outputs[0], nodes[1].outputs[0], -700, y), nodes

    rgb, _ = atlas("color", 360)
    data, maps = atlas("surface", -360)
    link(mix(mask.outputs[0], tint.outputs[0], rgb, 480, 540), bsdf.inputs["Base Color"])
    metal = mix(wear.outputs[0], maps[0].outputs["Alpha"], maps[1].outputs["Alpha"], -700, -850)
    link(mix(mask.outputs[0], tint.outputs["Alpha"], metal, 480, 300), bsdf.inputs["Metallic"])
    channels = create("SeparateXYZ", -445, -390)
    link(data, channels.inputs[0])
    link(
        mix(mask.outputs[0], (0.57, 0.57, 0.57, 1), channels.outputs[2], 480, 50),
        bsdf.inputs["Roughness"],
    )
    # RG is an encoded unit tangent normal. Reconstruct positive Z after filtering.
    xy = create("VectorMath", -245, -500)
    xy.operation = "MULTIPLY_ADD"
    xy.inputs[1].default_value, xy.inputs[2].default_value = (2, 2, 0), (-1, -1, 0)
    link(data, xy.inputs[0])
    dot = create("VectorMath", -40, -500)
    dot.operation = "DOT_PRODUCT"
    for i in (0, 1):
        link(xy.outputs[0], dot.inputs[i])
    z = create("Math", 140, -500)
    z.operation = "SUBTRACT"
    z.inputs[0].default_value = 1
    link(dot.outputs["Value"], z.inputs[1])
    root = create("Math", 320, -500)
    root.operation = "SQRT"
    link(z.outputs[0], root.inputs[0])
    encode = create("Math", 500, -500)
    encode.operation = "MULTIPLY_ADD"
    link(root.outputs[0], encode.inputs[0])
    encode.inputs[1].default_value = encode.inputs[2].default_value = 0.5
    n = create("CombineXYZ", 670, -380)
    for i in (0, 1):
        link(channels.outputs[i], n.inputs[i])
    link(encode.outputs[0], n.inputs[2])
    normal = create("NormalMap", 850, -380)
    normal.uv_map = uv.uv_map
    link(n.outputs[0], normal.inputs["Color"])
    link(mask.outputs[0], normal.inputs["Strength"])
    link(normal.outputs["Normal"], bsdf.inputs["Normal"])
    assert all(edge.is_valid for edge in tree.links)
    return mat


def apply(mesh, directory=ASSETS):
    source = json.loads((directory / "aircon.json").read_bytes())
    assert len(mesh.polygons) == len(source["triangles"])
    mesh.materials.clear()
    mesh.materials.append(coating(directory))
    mesh.attributes.new("Coated", "FLOAT", "FACE")
    uv = mesh.uv_layers.new(name="Casing")
    mask = mesh.attributes["Coated"].data
    for face, slot in zip(mesh.polygons, source["projections"]):
        if not slot:
            continue
        mask[face.index].value = 1
        view = source["views"][slot - 1]
        for i in face.loop_indices:
            p = mesh.vertices[mesh.loops[i].vertex_index].co
            uv.data[i].uv = [Vector(row[:3]).dot(p) + row[3] for row in view]
    mesh.update()


def verify_mounts(scene):
    """Independently intersect Blender's placed triangles, before adding the haze volume."""
    from mathutils.bvhtree import BVHTree

    scene.view_layers[0].update()
    vertices, faces, units = [], [], []
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        points = [obj.matrix_world @ v.co for v in obj.data.vertices]
        if obj.data.name == "Exchanger":
            units.append(
                (
                    obj,
                    BVHTree.FromPolygons(
                        points, [p.vertices[:] for p in obj.data.polygons], all_triangles=True
                    ),
                )
            )
        else:
            faces.extend([len(vertices) + j for j in t.vertices] for t in obj.data.loop_triangles)
            vertices.extend(points)
    rest = BVHTree.FromPolygons(vertices, faces, all_triangles=True)
    assert len(units) == 14 and len({obj.data for obj, _ in units}) == 1
    for i, (obj, tree) in enumerate(units):
        assert all(not tree.overlap(other) for _, other in units[:i])
        touches = set()
        for index, _ in tree.overlap(rest):
            poly = obj.data.polygons[index]
            points = [obj.data.vertices[j].co for j in poly.vertices]
            # Only the two support webs and rear fixing plates touch the cladding.
            if max(v.z for v in points) >= 0.123 and min(v.y for v in points) <= 0.164:
                raise ValueError(f"Obstruction at {obj.name} face {index}")
            touches.add(poly.center.x > 0)
        if len(touches) != 2:
            raise ValueError(f"Unseated wall mount: {obj.name}")
    return dict(units=len(units), meshCopies=1, supportedFeet=2 * len(units), bodyIntersections=0)
