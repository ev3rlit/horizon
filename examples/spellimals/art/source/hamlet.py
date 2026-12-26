"""Spellimals outdoor props. Build from the example directory with
blender -b --factory-startup -P art/source/hamlet.py -- art/hamlet.glb

Model in metres, game axes (x right, y up, z toward camera). Each item has
one mesh and shares a vertex-painted material, like the trees in nature.py.
"""
import math
import random
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Vector

rng = random.Random(47341)
pi = math.pi
oak, bark, pale, warm = '896044', '563e30', 'c3a071', 'a57a4e'
clay, sage, straw, fern = '9f573b', '677955', 'e1c992', '536247'
brass, bronze, pewter = 'dca753', '926032', '5d5851'
stone, linen, blossom = '918475', 'e3d7bb', 'ac4c39'


def color(rgb):
    return tuple(((int(rgb[i:i+2], 16)/255 + .055)/1.055)**2.4 for i in [0, 2, 4])


class Model:
    def __init__(self):
        self.bm = bmesh.new()
        self.tint = self.bm.verts.layers.float_color.new('Tint')

    def part(self, points, faces, center, rgb, bevel=0, turn=0, lean=0, smooth=False):
        bm = self.bm
        verts = [bm.verts.new(p) for p in points]
        surfaces = [bm.faces.new([verts[j] for j in face]) for face in faces]
        bmesh.ops.recalc_face_normals(bm, faces=surfaces)
        if bevel:
            edges = {e for v in verts for e in v.link_edges}
            result = bmesh.ops.bevel(bm, geom=verts + list(edges), offset=bevel,
                                     segments=1, affect='EDGES', clamp_overlap=True)
            verts = list({v for v in verts + result['verts'] if v.is_valid})
        if smooth:
            for face in surfaces:
                face.smooth = True
        rotation = Euler((lean, 0, turn)).to_matrix()
        tone = rng.uniform(.9, 1.08)
        base = color(rgb)
        for v in verts:
            x, y, z = v.co
            grain = .09*math.sin(47*y + 9*x + 33*z) + rng.uniform(-.065, .065)
            v[self.tint] = (*[c*tone*(1+grain) for c in base], 1)
            v.co = rotation @ v.co + Vector(center)

    def plank(self, center, size, rgb=oak, bevel=.014, **kw):
        corners = [(i*x/2, j*y/2, k*z/2) for k in (-1, 1)
                   for i, j in [(-1, -1), (1, -1), (1, 1), (-1, 1)] for x, y, z in [size]]
        faces = [(3, 2, 1, 0), (4, 5, 6, 7)] + [(i, (i+1)%4, (i+1)%4+4, i+4) for i in range(4)]
        self.part(corners, faces, center, rgb, bevel=min(bevel, min(size)*.28), **kw)

    def turned(self, center, profile, rgb, n=20, front=False):
        # Closed solid of revolution, with the radius and height of each ring.
        vertices = [(r*math.cos(i*2*pi/n), h, r*math.sin(i*2*pi/n))
                    for r, h in profile for i in range(n)]
        faces = [tuple(range(n)), tuple(range(len(vertices)-n, len(vertices)))]
        for j in range(0, len(vertices)-n, n):
            for i in range(n):
                a, b = j+i, j+(i+1)%n
                faces.append((a, b, b+n, a+n))
        self.part(vertices, faces, center, rgb, lean=pi/2 if front else 0, smooth=True)

    def bell(self, h, s):
        def cast(points, rgb):
            self.turned((0, h, 0), [(s*r, s*y) for r, y in points], rgb, n=24)
        cast([(.045, .175), (.12, .16), (.16, .115), (.188, -.073),
              (.206, -.122), (.255, -.17), (.252, -.2), (.22, -.2),
              (.168, -.14), (.12, .067), (.08, .102)], brass)
        cast([(.16, .076), (.177, .072), (.178, .054), (.16, .05)], bronze)
        cast([(.038, -.275), (.063, -.244), (.061, -.212), (.03, -.192),
              (.023, .16), (.053, .187), (.047, .275)], bronze)

    def roof(self, half, depth, h, slope, rows, cols, hue):
        rise = half*math.tan(slope)
        length = half/math.cos(slope)
        for side in [-1, 1]:
            self.plank((side*half*.49, h+rise*.49, 0),
                       (length, .105, depth), bark, turn=-side*slope)
            for j in range(rows):
                f = (j+.5)/rows
                for i in range(cols):
                    self.plank((side*(f*half+.026), h+(1-f)*rise+.087,
                                depth*((i+.5)/cols-.5)),
                               (length/rows+.04, .079, depth/cols-.004),
                               rng.choice(hue), .017, turn=-side*(slope-.104))
        self.plank((0, h+rise+.092, 0), (.15, .15, depth+.065), warm, .032)

    def export(self, name, mat):
        bm = self.bm
        bmesh.ops.triangulate(bm, faces=list(bm.faces))
        for v in bm.verts:
            x, y, z = v.co
            v.co = (x, -z, y)
        bm.normal_update()
        assert all(e.is_manifold for e in bm.edges)
        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()
        mesh.color_attributes.active_color = mesh.color_attributes['Tint']
        mesh.materials.append(mat)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        print(name, len(mesh.polygons), 'tris', list(round(v, 3) for v in obj.dimensions))
        return obj


def tower(m, large):
    s, y, w = (1.64, 1.265, .627) if large else (.95, .635, .348)
    for d in [-1, 1]:
        m.plank((d*w, (y+.246*s)/2, 0), (.105*s, y+.22*s, .115*s), oak, .018)
        m.plank((d*w, .078*s, 0), (.19*s, .156*s, .25*s), stone, .031)
        m.plank((d*w, y+.012*s, 0), (.125*s, .055*s, .136*s), pewter)
        m.plank((d*(w-.086*s), y+.126*s, -.069*s), (.302*s,.055*s,.068*s),
                warm, turn=-d*.785)
    m.plank((0, y+.28*s, 0), (w*2+.262*s, .12*s, .14*s), bark)
    m.bell(y, s)
    m.roof(.915 if large else .464, 1.08 if large else .59, y+.324*s, .53,
           4 if large else 2, 5 if large else 3, [clay, 'ad6445', '904b34'])


def cottage(m):
    m.plank((0, .14, 0), (2.55, .28, 1.9), stone, .05)
    m.plank((0, .88, 0), (2.48, 1.32, 1.831), linen)
    # Gable and beams under the small, weathered shingle roof.
    m.part([(x, y, z) for z in (-.92, .92) for x, y in [(-1.24, 1.51), (1.24, 1.51), (0, 2.35)]],
           [(0, 1, 2), (3, 4, 5), (0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0)], (0, 0, 0), straw)
    for d in [-1, 1]:
        for x in (-1.195, 1.195, -.39, .39):
            m.plank((x, .89, d*.925), (.117, 1.39, .125), oak)
        m.plank((0, 1.52, d*.949), (2.571, .115, .149), bark)
        m.plank((d*.787, .898, .942), (.546, .634, .104), bark)
        for side in [-1, 1]:
            for row in [-1, 1]:
                m.plank((d*.787+side*.111, .899+row*.13, 1), (.192, .226, .038), 'f2bf70')
        m.plank((d*.787, .57, 1.02), (.63, .077, .259), warm)
    for i in range(5):
        m.plank(((i-2)*.136, .674, .952), (.133, 1.293, .104), sage)
    m.plank((0, .067, 1.1), (.89, .134, .407), stone, .035)
    m.turned((.225, .671, 1.01), [(.049, -.02), (.047, .046)], brass, 10, True)
    m.roof(1.45, 2.24, 1.41, .603, 5, 8, [sage, fern, '768060', '626e50'])
    m.plank((.82, 2.108, -.519), (.38, .914, .398), stone, .028)
    m.plank((.82, 2.55, -.519), (.474, .152, .507), bark, .02)


def market(m):
    for d in [-1, 1]:
        m.plank((d*.977, .899, 0), (.122, 1.748, .13), oak)
        m.plank((d*.977, 1.669, 0), (.096, .09, 1.16), bark, lean=-.169)
    m.plank((0, 1.719, -.06), (2.183, .092, .136), bark)
    m.plank((0, .349, 0), (2.1, .698, .67), bark)
    for i in range(12):
        m.plank(((i-5.5)*.174, .34, .339), (.168, .656, .056), warm)
    m.plank((0, .72, 0), (2.249, .115, .89), pale)
    for i in range(9):
        shade = sage if i%2 == 0 else linen
        x = (i-4)*.259
        m.plank((x, 1.751, 0), (.256, .076, 1.234), shade, lean=-.169)
        m.plank((x, 1.486, .59), (.255, .193, .078), shade)
        m.turned((x, 1.417, .594), [(.105, -.027), (.11, .02)], shade, 12, True)
    for i in range(3):
        x = (i-1)*.613
        m.plank((x, .809, .153), (.587, .123, .506), warm)
        for j in range(6):
            m.turned((x+(j%3-1)*.165, .911, .06+(j//3)*.183),
                     [(.05,-.076), (.092, .023), (.052,.09)],
                     [blossom, brass, fern][i], 8)


def wheel(m):
    for i in range(14):
        a = i*pi/7
        x, y = math.cos(a), math.sin(a)
        m.plank((.908*x, .908*y, 0), (.165, .089, .44), warm, turn=a)
        for d in [-1, 1]:
            m.plank((.827*x, .827*y, d*.185), (.123, .401, .103), oak, turn=a)
        if i%2 == 0:
            m.plank((.444*x, .444*y, 0), (.858, .103, .307), bark, turn=a)
    m.turned((0, 0, 0), [(.177, -.29), (.213, -.213), (.21, .201), (.166, .29)], pale, 16, True)
    m.turned((0, 0, 0), [(.123, -.329), (.124, .33)], pewter, 12, True)


def sign(m):
    m.plank((0, .607, 0), (.128, 1.214, .128), bark)
    m.plank((0, .956, .088), (1, .309, .084), warm, turn=.073)
    m.plank((0, .953, .139), (.586, .051, .029), linen, turn=.073)
    for side in [-1, 1]:
        m.plank((.235, .972+side*.052, .142), (.185, .048, .032), linen, turn=-side*.615)


def target(m):
    m.plank((0, .531, 0), (.126, 1.062, .11), bark)
    for i, tint in enumerate([warm, linen, clay, linen, blossom]):
        r, z = .405-.081*i, .057+.021*i
        m.turned((0, .964, z), [(r*.98, -.082 if i==0 else -.013),
                                 (r, -.004), (r*.978, .012)], tint, 24, True)


def main():
    out, *extra = sys.argv[sys.argv.index('--')+1:]
    assert bpy.ops.wm.read_factory_settings(use_empty=True) == {'FINISHED'}
    mat = bpy.data.materials.new('Hamlet')
    if not mat.node_tree:
        mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    tint = nodes.new('ShaderNodeVertexColor')
    tint.layer_name = 'Tint'
    links.new(tint.outputs['Color'], shader.inputs['Base Color'])
    shader.inputs['Roughness'].default_value = .86
    models = {'Belfry': lambda m: tower(m, True), 'Chime': lambda m: tower(m, False),
              'Market': market, 'Cottage': cottage, 'Arrow': sign, 'Target': target,
              'Wheel': wheel, 'Bell': lambda m: m.bell(0, 1)}
    built = []
    for name, make in models.items():
        model = Model()
        make(model)
        obj = model.export(name, mat)
        built.append(obj)
        # Store a separate unwrap per prop so later repaints need no topology changes.
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        assert bpy.ops.object.mode_set(mode='EDIT') == {'FINISHED'}
        assert bpy.ops.mesh.select_all(action='SELECT') == {'FINISHED'}
        assert bpy.ops.uv.smart_project(angle_limit=.92, island_margin=.002) == {'FINISHED'}
        assert bpy.ops.object.mode_set(mode='OBJECT') == {'FINISHED'}
        obj.select_set(False)
    result = bpy.ops.export_scene.gltf(filepath=str(Path(out).resolve()), export_format='GLB',
                                       export_yup=True, export_animations=False,
                                       export_vertex_color='NAME', export_vertex_color_name='Tint',
                                       export_all_vertex_colors=False, export_materials='EXPORT')
    assert result == {'FINISHED'}
    if extra:
        for i, obj in enumerate(built):
            obj.location = ((i%4)*3.3, -(i//4)*3.6, max(0, -min(v.co.z for v in obj.data.vertices)))
        assert bpy.ops.wm.save_as_mainfile(filepath=str(Path(extra[0]).resolve())) == {'FINISHED'}


if __name__ == '__main__':
    main()
