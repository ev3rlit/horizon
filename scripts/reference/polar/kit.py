"""Build the Polar Relay kit in a fresh, background Blender process.

Blender units are metres. Each mesh is in local coordinates, front facing -Y.
Positions in the .blend only arrange the five modules on an inspection floor.
"""
import argparse
import json
import math
from pathlib import Path
import sys

import bmesh
import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import aircon_material

COLORS = {
    "frost": (0.62, 0.73, 0.78), "enamel": (0.49, 0.59, 0.62),
    "patch": (0.37, 0.47, 0.51), "steel": (0.22, 0.32, 0.37),
    "zinc": (0.28, 0.37, 0.40), "iron": (0.065, 0.13, 0.16),
    "rubber": (0.024, 0.043, 0.057), "glass": (0.055, 0.14, 0.19),
    "ochre": (0.59, 0.29, 0.04), "oxide": (0.57, 0.046, 0.016),
    "casing": (.45,.45,.45), "guard": (.56,.43,.26), "impeller": (.036,.034,.031),
}


def palette():
    mat = bpy.data.materials.new("M_Relay")
    if not mat.node_tree:
        mat.use_nodes = True
    tree = mat.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    pigment = tree.nodes.new("ShaderNodeVertexColor")
    pigment.layer_name = "Pigment"
    pigment.location = (-500, 260)
    tree.links.new(pigment.outputs["Color"], shader.inputs["Base Color"])
    for i, name in enumerate(("Roughness", "Metallic")):
        attr = tree.nodes.new("ShaderNodeAttribute")
        attr.attribute_name = name
        attr.location = (-500, -i*210)
        tree.links.new(attr.outputs["Fac"], shader.inputs[name])


def consolidate(obj):
    # One shared shader, with finish identifiers still available on each
    # polygon. There are no texture files or per-prop material copies.
    data = obj.data
    obj["finishes"] = [mat.name for mat in data.materials]
    data.attributes.new("Finish", "INT", "FACE")
    data.attributes.new("Metallic", "FLOAT", "FACE")
    data.attributes.new("Roughness", "FLOAT", "FACE")
    color = data.color_attributes.new("Pigment", "FLOAT_COLOR", "CORNER")
    for poly in data.polygons:
        name = data.materials[poly.material_index].name
        data.attributes["Finish"].data[poly.index].value = poly.material_index
        data.attributes["Metallic"].data[poly.index].value = float(name == "zinc")
        data.attributes["Roughness"].data[poly.index].value = {
            "glass": .19, "frost": .84, "rubber": .76, "zinc": .41}.get(name, .52)
        for i in poly.loop_indices:
            color.data[i].color = (*COLORS[name], 1)
    data.materials.clear()
    data.materials.append(bpy.data.materials["M_Relay"])
    data.update()


class Part:
    def __init__(self):
        self.points, self.faces, self.materials = [], [], []

    def loft(self, rings, finish, caps=True):
        """Closed hard-surface profiles with an optional material per band."""
        count, offset = len(rings[0]), len(self.points)
        for i, ring in enumerate(rings):
            assert len(ring) == count
            self.points.extend(ring)
            if not i:
                continue
            for j in range(count):
                p = offset + (i - 1) * count
                a, b = p + j, p + (j + 1) % count
                self.faces.append((a, b, b+count, a+count))
                self.materials.append(finish if isinstance(finish, str) else finish[i-1])
        if caps:
            self.faces += [tuple(range(offset, offset+count)), tuple(range(len(self.points)-count, len(self.points)))]
            self.materials += [finish, finish] if isinstance(finish, str) else [finish[0], finish[-1]]

    def panel(self, x, y, z, w, d, h, mat, cut=0, lip=0):
        # Clipped corners and a narrower face ring catch light at grazing angles.
        def section(depth, inset):
            a, b = w/2-inset, h/2-inset
            corners = [(-a, -b), (a, -b), (a, b), (-a, b)] if not cut else [
                (-a+cut,-b), (a-cut,-b), (a,-b+cut), (a,b-cut),
                (a-cut,b), (-a+cut,b), (-a,b-cut), (-a,-b+cut)]
            return [(x+u, y+depth, z+v) for u, v in corners]
        rings = [section(d/2, 0), section(-d/2+lip, 0)]
        if lip:
            rings.append(section(-d/2, lip))
        self.loft(rings, mat)

    def rod(self, a, b, radius, mat, count=8):
        axis = (Vector(b)-Vector(a)).normalized()
        u = axis.orthogonal().normalized()
        v = axis.cross(u)
        self.loft([[Vector(c) + radius*(u*math.cos(i*math.tau/count) + v*math.sin(i*math.tau/count))
                    for i in range(count)] for c in (a, b)], mat)

    def build(self, name, x, z):
        data = bpy.data.meshes.new(name)
        data.from_pydata(self.points, [], self.faces)
        names = list(dict.fromkeys(self.materials))
        for slot in names:
            data.materials.append(bpy.data.materials[slot])
        for f, slot in zip(data.polygons, self.materials, strict=True):
            f.material_index = names.index(slot)
        bm = bmesh.new()
        bm.from_mesh(data)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        assert all(e.is_manifold for e in bm.edges)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
        bm.to_mesh(data)
        bm.free()
        data.update()
        assert not data.validate()
        obj = bpy.data.objects.new(name, data)
        bpy.context.scene.collection.objects.link(obj)
        obj.location = (x, 0, z)
        # Keep editable, UV-ready source objects. The reference pass consumes
        # the numeric material slots only.
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        assert bpy.ops.object.mode_set(mode="EDIT") == {"FINISHED"}
        bpy.ops.mesh.select_all(action="SELECT")
        assert bpy.ops.uv.smart_project(island_margin=.004) == {"FINISHED"}
        assert bpy.ops.object.mode_set(mode="OBJECT") == {"FINISHED"}
        obj.select_set(False)
        return obj


def hatch():
    p = Part()
    p.panel(0, 0, 0, 1.55, .23, 2.49, "steel", .15, .04)
    p.panel(0, -.112, 0, 1.36, .093, 2.31, "rubber", .105, .022)
    p.panel(0, -.16, -.025, 1.24, .078, 2.18, "iron", .09, .022)
    p.panel(0, -.205, .12, .92, .044, 1.53, "rubber", .065)
    p.panel(0, -.23, .31, .73, .025, .87, "glass", .035)
    p.panel(0, -.235, -.22, .98, .055, .059, "steel")
    p.panel(0, -.19, 1.073, 1.5, .27, .08, "patch", .021)
    p.panel(0, -.204, -.97, 1.29, .12, .065, "zinc")
    for z in (-.81, .05, .83):
        p.rod((-.63,-.176,z-.093), (-.63,-.176,z+.098), .052, "zinc")
        p.panel(-.58,-.189,z,.2,.064,.07,"steel")
    for x in (-.71, .71):
        for z in (-.89, -.46, .46, .89):
            p.rod((x,-.103,z), (x,-.133,z), .022, "iron", 6)
    for z in (-.36, .14):
        p.rod((.478,-.19,z), (.478,-.312,z), .03, "ochre")
    p.rod((.478,-.305,-.392), (.478,-.305,.172), .034, "ochre")
    return p.build("Hatch", 0, 1.245)


def exchanger():
    # This model is built separately from the CC0 source, never re-modelled
    # from primitives. Keep its original pivot and face-order projection table.
    model = json.loads((aircon_material.ASSETS / "aircon.json").read_bytes())
    mesh = bpy.data.meshes.new("Exchanger")
    mesh.from_pydata(model["vertices"], [], [f[:3] for f in model["triangles"]])
    pigment = mesh.color_attributes.new("Pigment", "FLOAT_COLOR", "CORNER")
    for face, tri in zip(mesh.polygons, model["triangles"], strict=True):
        name = model["materials"][tri[3]]
        for i in face.loop_indices:
            pigment.data[i].color = (*COLORS[name], float(name == "zinc"))
    aircon_material.apply(mesh)
    obj = bpy.data.objects.new("Exchanger", mesh)
    obj.location = (2, 0, 0)
    obj.color = (.78, .78, .78, 1)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def receiver():
    p = Part()
    # Radius 1 m. The concave front and ribbed rim form one watertight shell.
    profile = [(.09,.186),(.5,.148),(.87,.055),(1,0),(1,-.036),(.961,-.045),
               (.935,-.007),(.73,.05),(.46,.096),(.18,.118)]
    p.loft([[(r*math.cos(i*math.tau/32),y,r*math.sin(i*math.tau/32)) for i in range(32)]
            for r,y in profile], ["iron","steel","zinc","iron","frost","zinc","patch","patch","patch"])
    p.rod((0,.131,0),(0,.41,0),.143,"steel",16)
    for i in range(3):
        t = math.tau*i/3
        p.rod((.82*math.cos(t),.045,.82*math.sin(t)),(0,-.526,0),.012,"zinc",6)
    p.rod((0,-.432,0),(0,-.615,0),.061,"iron",12)
    return p.build("Receiver", 4.3, 1)


def winch():
    p = Part()
    p.panel(0,0,-.402,1.46,.92,.19,"steel",.056,.018)
    for x in (-.535,.535):
        p.panel(x,0,-.09,.18,.6,.71,"iron",.058,.026)
        p.rod((x-.07,0,.09),(x+.07,0,.09),.398,"ochre",20)
    p.rod((-.695,0,.09),(.695,0,.09),.153,"zinc",16)
    rings = []
    for i in range(31):
        x, r = -.47 + i*.94/30, .314 if i % 2 else .287
        rings.append([(x,r*math.cos(j*math.tau/16),.09+r*math.sin(j*math.tau/16)) for j in range(16)])
    p.loft(rings, "rubber")
    return p.build("Winch", 6.6, .497)


def shelter():
    p = Part()
    # Structural shell, load-bearing skid, upper maintenance ledge and ribs.
    p.panel(0,0,0,18,8,12,"enamel",1.27,.39)
    p.panel(0,-.145,-5.64,16.4,8.1,1.02,"steel",.33,.12)
    p.panel(0,-.09,5.87,15.87,8.12,.48,"patch",.148,.09)
    for z in (-3.72,-.86,2.61):
        p.panel(0,-3.984,z,17.49,.176,.103,"patch")
    for x in (-8.31,-6.37,-1.78,2.94,7.1,8.26):
        p.panel(x,-3.926,.42,.145,.336,8.69,"patch")
    for x in (-5.4,4.62):
        p.panel(x,-4.031,1.53,1.37,.19,1.69,"steel",.13,.044)
        p.panel(x,-4.113,1.54,1.13,.135,1.39,"glass",.111,.029)
        p.panel(x,-4.14,1.54,1.225,.231,.086,"zinc")
    return p.build("Shelter", 18, 6.15)


def export(objects, path):
    # The four untextured models use positions and per-face material IDs.
    kit = {}
    dg = bpy.context.evaluated_depsgraph_get()
    for obj in objects:
        evaluated = obj.evaluated_get(dg)
        mesh = evaluated.to_mesh()
        try:
            mesh.calc_loop_triangles()
            vertices = [[round(x, 5) for x in v.co] for v in mesh.vertices]
            slots = mesh.attributes["Finish"].data
            triangles = [[*t.vertices, slots[t.polygon_index].value] for t in mesh.loop_triangles]
            assert all((Vector(vertices[b])-Vector(vertices[a])).cross(
                Vector(vertices[c])-Vector(vertices[a])).length > 1e-10 for a,b,c,_ in triangles)
            kit[obj.name] = dict(vertices=vertices, triangles=triangles,
                                 materials=list(obj["finishes"]))
            print(obj.name, len(triangles), "triangles", tuple(round(x, 3) for x in obj.dimensions))
        finally:
            evaluated.to_mesh_clear()
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_text(json.dumps(kit, separators=(",",":"))+"\n")
    assert json.loads(path.read_text()) == kit


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--blend", type=Path, required=True)
    parser.add_argument("--export", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:])
    if not bpy.app.background or bpy.data.filepath:
        raise RuntimeError("Run with -b --factory-startup in a fresh Blender process")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"
    for name, color in COLORS.items():
        mat = bpy.data.materials.new(name)
        mat.diffuse_color = (*color, 1)
        if mat.node_tree:
            shader = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
            shader.inputs["Base Color"].default_value = (*color, 1)
    objects = [hatch(), receiver(), winch(), shelter()]
    exchanger()
    palette()
    for obj in objects:
        consolidate(obj)
    for name in COLORS:
        bpy.data.materials.remove(bpy.data.materials[name])
    bpy.context.view_layer.update()
    args.blend.parent.mkdir(exist_ok=True, parents=True)
    assert bpy.ops.wm.save_as_mainfile(filepath=str(args.blend.resolve()), copy=True) == {"FINISHED"}
    if args.export:
        export(objects, args.export)


if __name__ == "__main__":
    main()
