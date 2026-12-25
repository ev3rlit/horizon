"""Derive one shared Polar Relay condenser from the pinned 2K Blender source.

Use an empty background session with --disable-autoexec. The island numbers
below refer to the authoring mesh's vertex order, identical on both finishes.
"""

import argparse
from pathlib import Path
import json
import sys

import bmesh
import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from aircon_source import check
from aircon_bake import projection, bake

MODEL = "exterior_aircon_unit"
GRID = 50000  # 20 micrometres per unit in the inspection vertex buffer


def islands(mesh):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    parts = []
    for v in bm.verts:
        if v.tag:
            continue
        stack, ids, faces = [v], [], set()
        while stack:
            current = stack.pop()
            if current.tag:
                continue
            current.tag = True
            ids.append(current.index)
            faces.update(f.index for f in current.link_faces)
            stack.extend(e.other_vert(current) for e in current.link_edges)
        parts.append((sorted(ids), sorted(faces)))
    bm.free()
    assert len(parts) == 118 and len(mesh.loop_triangles) == 9493
    return parts


def simplify(mesh, section, budget, keep=lambda f: True, hull=False):
    """Reduce each piece separately so tiny blades cannot collapse into the case."""
    ids, faces = section
    work = bmesh.new()
    verts = {i: work.verts.new(mesh.vertices[i].co) for i in ids}
    if hull:
        bmesh.ops.convex_hull(work, input=list(work.verts))
    else:
        for i in faces:
            face = mesh.polygons[i]
            if keep(face):
                work.faces.new([verts[j] for j in face.vertices])
    bmesh.ops.delete(work, geom=[v for v in work.verts if not v.link_faces], context="VERTS")
    work.normal_update()
    bmesh.ops.triangulate(work, faces=list(work.faces))
    data = bpy.data.meshes.new("Reduction")
    work.to_mesh(data)
    work.free()
    obj = bpy.data.objects.new("Reduction", data)
    bpy.context.scene.collection.objects.link(obj)
    if len(data.polygons) > budget:
        dec = obj.modifiers.new("Local silhouette", "DECIMATE")
        dec.ratio = budget / len(data.polygons)
        dec.use_collapse_triangulate = True
    result = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    points = [[result.vertices[i].co.copy() for i in t.vertices] for t in result.loop_triangles]
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(data)
    return points


def reduce_model(mesh, parts):
    vertices, faces, materials, indexed = [], [], [], {}

    def put(finish, points):
        if finish not in materials:
            materials.append(finish)
        ring = []
        for p in points:
            key = tuple(round(c * GRID) / GRID for c in p)
            if key not in indexed:
                indexed[key] = len(vertices)
                vertices.append(key)
            ring.append(indexed[key])
        for i in range(1, len(ring) - 1):
            a, b, c = ring[0], ring[i], ring[i + 1]
            p, q, r = (Vector(vertices[j]) for j in (a, b, c))
            if (q - p).cross(r - p).length > 1e-9:
                faces.append((a, b, c, materials.index(finish)))

    def piece(i, n, finish, **opt):
        for tri in simplify(mesh, parts[i], n, **opt):
            # Projection of the outer sheet must not leak into the inlet.
            if (
                i == 3
                and max(v.y for v in tri) > -0.098
                and all((v.x + 0.09) ** 2 + (v.z - 0.36) ** 2 < 0.228**2 for v in tri)
            ):
                put("impeller", tri)
            elif (
                i in (7, 8, 9, 10, 65, 68, 72)
                and abs((tri[1] - tri[0]).cross(tri[2] - tri[0]).normalized().x) > 0.94
            ):
                put("casing", tri)
            else:
                put(finish, tri)

    def bounds(i):
        coords = list(zip(*(mesh.vertices[j].co for j in parts[i][0])))
        return [(min(v), max(v)) for v in coords]

    # Preserve the circular intake, flange, pressed access panel and outer lip.
    piece(3, 118, "casing")
    piece(5, 24, "casing", hull=True)
    piece(71, 16, "casing", hull=True)
    piece(72, 20, "guard", hull=True)
    # The rear shell spends 2310 triangles on punched ventilation slots.
    # Project those into the side bakes. The three folded sides use the
    # original shell limits, meeting the front lip behind the corner seam.
    (x0, x1), (_, y1), (z0, z1) = bounds(4)
    y0 = min(v.co.y for v in mesh.vertices if abs(v.co.x) > x1 - 0.0001)
    # Stop the back edges under the rolled lid instead of outside its radius.
    y1 = min(y1, bounds(5)[1][1] - 0.002)
    for a, b in [((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))]:
        put("casing", [(*a, z0), (*b, z0), (*b, z1), (*a, z1)])
    piece(0, 10, "rubber")
    # Keep open air between the guard, four pitched blades and dark coil.
    # Keep the full frontal width. A diagonal across the entire louvre
    # disappears at shallow angles, the most important inspection view.
    piece(73, 40, "guard")
    for i in range(14, 59):
        (a, b), (c, _), (e, f) = bounds(i)
        put("guard", [(a, c, e), (b, c, e), (b, c, f), (a, c, f)])
    piece(113, 18, "iron")
    for i in range(114, 118):
        piece(i, 12, "impeller")
    # Double-sided sheet metal on the brackets keeps the pierced gussets.
    for i, side in ((7, 1), (9, -1)):
        piece(
            i,
            36,
            "zinc",
            keep=lambda f: f.normal.x * side > 0.99
            or abs(f.normal.z) > 0.97
            and ((f.normal.z > 0 and f.center.z > 0.096) or (f.normal.z < 0 and f.center.z < 0.06)),
        )
        piece(i + 1, 12, "zinc")
        piece(i + 5, 12, "steel", hull=True)
    # Service loops and valve bodies remain in relief. The free-hanging
    # condensate hose is omitted for the stacked, wall-fed installation.
    for i in (60, 61, 62, 63):
        # Follow the original six-vertex cable rings. Blind decimation
        # collapses the thin cross sections, leaving disconnected spikes.
        ids = parts[i][0]
        assert len(ids) == 13 * 6
        samples = (0, 3, 5, 7, 9, 12) if i < 62 else (0, 3, 6, 9, 12)
        rings = [[mesh.vertices[ids[k * 6 + j]].co for j in (0, 2, 4)] for k in samples]
        for a, b in zip(rings, rings[1:]):
            for j in range(3):
                put("rubber" if i < 62 else "ochre", [a[j], b[j], b[j - 1], a[j - 1]])
    for i in (65, 68):
        piece(i, 12, "ochre", hull=True)

    print("Reduced", len(vertices), "vertices,", len(faces), "triangles", flush=True)
    return dict(grid=GRID, vertices=vertices, triangles=faces, materials=materials)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    if not bpy.app.background or bpy.data.filepath:
        raise RuntimeError("Run with -b --factory-startup in a fresh process")
    directory = args.out.resolve()
    directory.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.open_mainfile(filepath=str(check(args.source)), load_ui=False, use_scripts=False)
    mesh = bpy.data.objects[MODEL].data
    parts = islands(mesh)
    model = reduce_model(mesh, parts)
    projection(model)
    objects = [bpy.data.objects[n] for n in (MODEL, MODEL + "_rusted")]
    assert parts == islands(objects[1].data)
    assert len(model["triangles"]) <= 650
    assert max(abs(v) for point in model["vertices"] for v in point) * GRID < 32768
    bake(objects, parts, directory)
    (directory / "aircon.json").write_text(json.dumps(model, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
