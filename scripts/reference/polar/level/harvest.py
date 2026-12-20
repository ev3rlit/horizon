"""Extract selected assemblies, UVs and split normals from the pinned glTF kits.

Run in a fresh background Blender. Nothing is written to the vendor files.
The temporary transfer buffers use Y up and point the front towards +Z.
"""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys

import bpy
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import aircon
import sources

# A named component may have several nodes with parent transforms, e.g. the
# camera and its mounting arm. Keep them as one placement, preserving pivots.
MODULES = {
    "modular_fire_escape": {
        "Steps": [3],
        "Ladder": [4],
        "Landing": [2],
        "Balustrade": [1],
    },
    "modular_industrial_pipes_01": {"Riser": [0], "Offset": [2], "Valve": [6], "Elbow": [7]},
    "modular_electric_cables": {"Junction": [37], "Switch": [48]},
    "modular_airduct_rectangular_01": {"Duct": [4], "Vent": [12], "Diffuser": [13]},
    "industrial_wall_lamp": {"Sconce": [0]},
    "utility_box_01": {"Cabinet": [0]},
    "power_box_01": {"Breakers": [0, 1]},
    "overhead_crane": {"Hoist": [1]},
    "Barrel_01": {"Drum": [0]},
    "metal_toolbox": {"Tools": [0, 1, 2, 3, 4, 5]},
    "modular_factory_facade": {"Door": [175], "Window": [19]},
    "security_camera_02": {"Camera": [0, 1]},
    "modular_electricity_poles": {"Insulators": [25]},
    "portable_generator": {"Generator": [0, 1, 2, 3]},
}


def read_part(objects, surface, skip=lambda obj, tri: False):
    vertex, faces, lookup = [], [], {}
    for obj in objects:
        mesh = obj.data
        matrix = obj.matrix_world
        normal = matrix.to_3x3().inverted().transposed()
        uv = mesh.uv_layers.active
        flip = matrix.to_3x3().determinant() < 0
        for tri in mesh.loop_triangles:
            if skip(obj, tri):
                continue
            material = surface(obj.material_slots[tri.material_index].material)
            face = []
            for j in reversed(tri.loops) if flip else tri.loops:
                p = matrix @ mesh.vertices[mesh.loops[j].vertex_index].co
                n = (normal @ mesh.corner_normals[j].vector).normalized()
                st = uv.data[j].uv
                # glTF and our texture buffers both start on the upper row.
                key = (p.x, p.z, -p.y, n.x, n.z, -n.y, st.x, 1 - st.y, material)
                if key not in lookup:
                    lookup[key] = len(vertex)
                    vertex.append(key)
                face.append(lookup[key])
            faces.append(face)
    verts = np.asarray(vertex, dtype="<f4")
    extent = np.ptp(verts[:, :3], axis=0)
    center = verts[:, :3].min(axis=0) + extent * 0.5
    verts[:, :3] -= center
    assert np.isfinite(verts).all() and min(extent) > 0
    return verts, np.asarray(faces, dtype="<u4"), extent.tolist()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--source", type=Path, default=sources.CACHE)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    if not bpy.app.background or bpy.data.filepath:
        raise RuntimeError("Run in an empty background instance with --disable-autoexec")
    directory = args.out.resolve()
    directory.mkdir(parents=True, exist_ok=True)
    root = args.source.resolve()
    print("Verified:", sources.verify(root))
    materials, parts = [], {}
    for asset, names in MODULES.items():
        bpy.ops.wm.read_factory_settings(use_empty=True)
        gltf = root / asset / (asset + "_2k.gltf")
        source = json.loads(gltf.read_bytes())
        # The loader resolves only references covered by the pinned manifest.
        for item in source["images"] + source["buffers"]:
            assert item["uri"] in sources.MANIFEST["assets"][asset]["files"]
        bpy.ops.import_scene.gltf(filepath=str(gltf), import_pack_images=False)
        bpy.context.view_layer.update()
        table = {o.name: o for o in bpy.context.selected_objects}

        def surface(mat):
            key = mat.name.split(".")[0]
            src = next(m for m in source["materials"] if m["name"] == key)
            pbr = src["pbrMetallicRoughness"]

            def path(slot):
                image = source["textures"][slot["index"]]["source"]
                return asset + "/" + source["images"][image]["uri"]

            entry = dict(
                asset=asset,
                name=key,
                rgb=path(pbr["baseColorTexture"]),
                arm=path(pbr["metallicRoughnessTexture"]),
                normal=path(src["normalTexture"]),
                metal=pbr.get("metallicFactor", 1),
                glass=src.get("alphaMode") == "BLEND",
            )
            if "emissiveTexture" in src:
                entry["emission"] = path(src["emissiveTexture"])
            if entry not in materials:
                materials.append(entry)
            return materials.index(entry)

        def save(name, nodes, objects, material, skip):
            vertices, faces, size = read_part(objects, material, skip)
            parts[name] = dict(
                asset=asset,
                nodes=nodes,
                size=size,
                vertices=sha256(vertices.tobytes()).hexdigest(),
                indices=sha256(faces.tobytes()).hexdigest(),
            )
            vertices.tofile(directory / (name + ".verts"))
            faces.tofile(directory / (name + ".tris"))
            print("MODULE", name, len(vertices), len(faces), [round(s, 3) for s in size], flush=True)

        for name, nodes in names.items():
            objects = [table[source["nodes"][i]["name"]] for i in nodes]

            # The kit's return rail protrudes into the neighbouring bay.
            # Retain the treads and stringers between the station handrails.
            def skip(obj, tri):
                return name == "Steps" and any(
                    (obj.matrix_world @ obj.data.vertices[i].co).y > obj.location.y + 0.54
                    for i in tri.vertices
                )

            save(name, nodes, objects, surface, skip)

    asset = "exterior_aircon_unit"
    bpy.ops.wm.open_mainfile(filepath=str(aircon.check(root / asset)), load_ui=False, use_scripts=False)
    obj = bpy.data.objects[asset + "_rusted"]
    hose = set(aircon.islands(obj.data)[64][1])

    def condenser(mat):
        path = asset + "/textures/" + mat.name
        entry = dict(
            asset=asset,
            name=mat.name,
            rgb=path + "_diff_2k.png",
            normal=path + "_nor_gl_2k.png",
            roughness=path + "_rough_2k.png",
            metalness=path + "_metal_2k.png",
            metal=1,
            glass=False,
        )
        if entry not in materials:
            materials.append(entry)
        return materials.index(entry)

    save("Condenser", [1], [obj], condenser, lambda obj, tri: tri.polygon_index in hose)
    (directory / "harvest.json").write_text(
        json.dumps(dict(parts=parts, materials=materials), indent=2) + "\n"
    )


if __name__ == "__main__":
    main()
