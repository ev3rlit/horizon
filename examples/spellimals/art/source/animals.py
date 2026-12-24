"""Sculpt, rig and export the Spellimals herd.

    blender -b --factory-startup -P art/source/animals.py -- art/animals.glb [preview-dir] [species ...]

A species is a list of anatomical masses. Each mass names the bone it follows,
its coat and the length of its hair. One smooth surface is extracted from all
of them, so joints, colour borders and hair length share the same blend.

Everything below is in game space: x left/right, y up, z towards the nose.
The exported contract is read by ../../species.ts:
  COLOR_0.rgb  linear coat colour      COLOR_0.a  hair length / FUR
  TEXCOORD_0.x roughness               TEXCOORD_0.y  clumping (0 straight, 1 wool)
  socket_*     empties parented to a bone, +Z is the firing direction
"""
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

FUR = 0.32
LEGS = ('FL', 'FR', 'BL', 'BR')
BONES = ['body', 'neck', 'head', 'earL', 'earR', 'tail'] + [p + s for s in LEGS for p in ('leg', 'shin')]
PARENT = {'neck': 'body', 'head': 'neck', 'earL': 'head', 'earR': 'head', 'tail': 'body'}
PARENT |= {'leg' + s: 'body' for s in LEGS} | {'shin' + s: 'leg' + s for s in LEGS}


def srgb(code):
    c = np.array([int(code[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def hashed(p, scale):
    """Smooth value noise in [0, 1], stable between runs."""
    q = p * scale
    i = np.floor(q)
    f = q - i
    f = f * f * (3 - 2 * f)
    out = 0
    for c in np.ndindex(2, 2, 2):
        n = np.sin((i + c) @ np.array([127.1, 311.7, 74.7])) * 43758.5453
        w = np.prod(np.where(np.array(c) == 1, f, 1 - f), axis=-1)
        out = out + w * (n - np.floor(n))
    return out


class Animal:
    def __init__(self, name):
        self.name = name
        self.masses = []
        self.pivots = {}
        self.sockets = {}
        self.details = []
        self.paint = None
        self.lids = []
        self.big, self.sunk = 1.0, 0.0

    def young(self, head, legs):
        """Infant proportions from an adult skeleton: a larger head on shorter
        legs. Call it after the masses; features then go through `at`."""
        hip = min(self.pivots['leg' + s][1] for s in LEGS)
        self.big, self.sunk, self.hip, self.keep = head, hip * (1 - legs), hip, legs
        for i, m in enumerate(self.masses):
            m = list(m)
            if m[1] in ('head', 'earL', 'earR'):
                m[2] = self.at(m[2])
                if m[0] == 'limb':
                    m[3], m[4], m[5] = self.at(m[3]), m[4] * head, m[5] * head
                else:
                    m[3] = m[3] * head
            else:
                m[2] = self.lower(m[2])
                if m[0] == 'limb':
                    m[3] = self.lower(m[3])
            self.masses[i] = tuple(m)
        for b, p in self.pivots.items():
            if b != 'head':
                self.pivots[b] = self.at(p) if b.startswith('ear') else self.lower(p)
        self.neck = np.array(self.pivots['head'], float)
        self.pivots['head'] = self.lower(self.neck)
        self.focus = self.at(self.focus)

    def lower(self, p):
        p = np.array(p, float)
        # Feet keep their thickness; only the span between sole and hip shrinks.
        foot = 0.12
        y = p[1]
        p[1] = y if y < foot else foot + (y - foot) * self.keep if y < self.hip else y - self.sunk + foot * (1 - self.keep)
        return p

    def at(self, p):
        """An adult head position, moved to the young head."""
        n = np.array(getattr(self, 'neck', self.pivots['head']), float)
        if self.big == 1.0:
            return np.array(p, float)
        return self.lower(n) + (np.array(p, float) - n) * self.big

    def adult(self, p, head):
        """Undo `young` so that markings are painted in adult coordinates."""
        if self.big == 1.0:
            return p
        body = p.copy()
        rise = self.sunk - 0.12 * (1 - self.keep)
        y = p[:, 1]
        body[:, 1] = np.where(y < 0.12, y, np.where(y < self.hip - rise, 0.12 + (y - 0.12) / self.keep, y + rise))
        back = self.neck + (p - self.lower(self.neck)) / self.big
        return body + head[:, None] * (back - body)

    # A tapered limb. `flat` squashes the cross section along one axis.
    def limb(self, bone, a, b, ra, rb, coat, hair=0.05, k=0.09, wool=0.0, rough=0.9, flat=None):
        self.masses.append(('limb', bone, np.array(a, float), np.array(b, float), ra, rb, coat, hair, k, wool, rough, flat))

    def ball(self, bone, at, radii, coat, hair=0.05, k=0.09, wool=0.0, rough=0.9, tilt=0.0):
        self.masses.append(('ball', bone, np.array(at, float), np.array(radii, float), tilt, None, coat, hair, k, wool, rough, None))

    def both(self, kind, bone, at, *rest, **kw):
        for s, tag in ((1, 'L'), (-1, 'R')):
            flip = lambda v: (v[0] * s, v[1], v[2])
            name = bone + tag if bone in ('ear',) else bone
            if kind == 'limb':
                b, *more = rest
                self.limb(name, flip(at), flip(b), *more, **kw)
            else:
                self.ball(name, flip(at), *rest, **kw)

    def leg(self, where, hip, knee, foot, radii, coat, hair, shoe, shoe_size, hoof=True, k=0.1):
        """hip > knee > foot, plus a cloven hoof or a soft paw."""
        for s, tag in ((1, 'L'), (-1, 'R')):
            id = where + tag
            h, n, f = (np.array((p[0] * s, p[1], p[2])) for p in (hip, knee, foot))
            r0, r1, r2 = radii
            self.pivots['leg' + id] = h
            self.pivots['shin' + id] = n
            self.limb('leg' + id, h, n, r0, r1, coat, hair, k)
            self.limb('shin' + id, n, f, r1, r2, coat, hair * 0.62, 0.05)
            if hoof:
                for t in (1, -1):
                    base = f + np.array([t * shoe_size * 0.42, -f[1] + shoe_size * 0.42, shoe_size * 0.5])
                    self.limb('shin' + id, f + (0, 0.0, 0.0), base, r2 * 0.86, shoe_size * 0.5, shoe, 0, 0.025, rough=0.42)
            else:
                self.ball('shin' + id, f + np.array([0, -f[1] + shoe_size * 0.62, shoe_size * 0.42]),
                          (shoe_size, shoe_size * 0.66, shoe_size * 1.25), shoe, hair * 0.4, 0.05)

    def field(self, p):
        """Distance of every mass, for points [N, 3]."""
        for m in self.masses:
            kind, _, a, b, ra, rb, *_, flat = m
            if kind == 'limb':
                q, s, t = p, a, b
                if flat is not None:
                    q, s, t = p / flat, a / flat, b / flat
                ab = t - s
                u = np.clip(((q - s) @ ab) / (ab @ ab), 0, 1)
                d = np.linalg.norm(q - s - u[:, None] * ab, axis=1) - (ra + (rb - ra) * u)
                yield d * (1 if flat is None else min(flat))
            else:
                c, s = math.cos(-ra), math.sin(-ra)
                q = p - a
                q = np.stack([q[:, 0], c * q[:, 1] - s * q[:, 2], s * q[:, 1] + c * q[:, 2]], 1)
                k0 = np.linalg.norm(q / b, axis=1)
                k1 = np.linalg.norm(q / (b * b), axis=1)
                yield np.where(k1 > 1e-6, k0 * (k0 - 1) / np.maximum(k1, 1e-6), -b.min())

    def surface(self, p):
        total = None
        for m, d in zip(self.masses, self.field(p)):
            k = m[8]
            if total is None:
                total = d
                continue
            h = np.clip(0.5 + 0.5 * (total - d) / k, 0, 1)
            total = total * (1 - h) + d * h - k * h * (1 - h)
        return total

    def normal(self, p, e=0.004):
        g = np.stack([self.surface(p + np.eye(3)[i] * e) - self.surface(p - np.eye(3)[i] * e) for i in range(3)], 1)
        return g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)

    def cast(self, origin, direction):
        """The skin along a ray from inside, so features sit on any head."""
        o, d = np.array(origin, float), np.array(direction, float)
        d /= np.linalg.norm(d)
        steps = np.arange(0, 1.4, 0.004)
        inside = self.surface(o + steps[:, None] * d) < 0
        return o + d * steps[np.where(inside)[0].max()], d


# --- naive surface nets ----------------------------------------------------
def extract(animal, cell):
    lo = np.min([np.minimum(m[2], m[3]) - 0.4 if m[0] == 'limb' else m[2] - m[3] - 0.15 for m in animal.masses], 0)
    hi = np.max([np.maximum(m[2], m[3]) + 0.4 if m[0] == 'limb' else m[2] + m[3] + 0.15 for m in animal.masses], 0)
    n = np.ceil((hi - lo) / cell).astype(int) + 1
    axes = [lo[i] + np.arange(n[i]) * cell for i in range(3)]
    grid = np.stack(np.meshgrid(*axes, indexing='ij'), -1).reshape(-1, 3)
    v = np.concatenate([animal.surface(part) for part in np.array_split(grid, 12)]).reshape(n)
    cells = np.zeros(n - 1, bool)
    signs = v < 0
    corner = lambda a, c: a[c[0]:n[0] - 1 + c[0], c[1]:n[1] - 1 + c[1], c[2]:n[2] - 1 + c[2]]
    count = sum(corner(signs, c).astype(int) for c in np.ndindex(2, 2, 2))
    cells = (count > 0) & (count < 8)
    where = np.argwhere(cells)
    ids = -np.ones(n - 1, int)
    ids[cells] = np.arange(len(where))
    acc, hits = np.zeros((len(where), 3)), np.zeros(len(where))
    corners = list(np.ndindex(2, 2, 2))
    for a in corners:
        for axis in range(3):
            if a[axis]:
                continue
            b = tuple(a[i] + (i == axis) for i in range(3))
            va, vb = v[tuple((where + a).T)], v[tuple((where + b).T)]
            cross = (va < 0) != (vb < 0)
            t = np.where(cross, va / np.where(cross, va - vb, 1), 0)
            acc += np.where(cross[:, None], np.array(a) + t[:, None] * np.eye(3)[axis], 0)
            hits += cross
    points = lo + (where + acc / hits[:, None]) * cell
    faces = []
    for axis in range(3):
        u, w = (axis + 1) % 3, (axis + 2) % 3
        sl = [slice(1, n[i] - 1) for i in range(3)]
        sl[axis] = slice(0, n[axis] - 1)
        nx = list(sl)
        nx[axis] = slice(1, n[axis])
        a, b = signs[tuple(sl)], signs[tuple(nx)]
        off = np.array([s.start for s in sl])
        for flip, mask in ((False, a & ~b), (True, ~a & b)):
            at = np.argwhere(mask) + off
            q = []
            for du, dw in ((0, 0), (1, 0), (1, 1), (0, 1)):
                c = at.copy()
                c[:, u] -= 1 - du
                c[:, w] -= 1 - dw
                q.append(ids[tuple(c.T)])
            quad = np.stack(q, 1)
            faces.append(quad[:, ::-1] if flip else quad)
    faces = np.concatenate(faces)
    # Snap every vertex to the implicit surface: smoother than the lattice.
    for _ in range(3):
        points -= animal.normal(points) * animal.surface(points)[:, None]
    return points, faces


def blender(p):
    p = np.asarray(p)
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)


def game(p):
    return np.stack([p[..., 0], p[..., 2], -p[..., 1]], -1)


def influence(animal, p):
    """Bone weights and coat blend from the same distances."""
    d = np.stack(list(animal.field(p)))
    near = d - d.min(0)
    share = np.exp(-near / 0.035)
    share /= share.sum(0)
    soft = np.exp(-near / 0.05)
    bones = np.zeros((len(p), len(BONES)))
    for m, w in zip(animal.masses, soft):
        bones[:, BONES.index(m[1])] += w
    keep = np.argsort(-bones, 1)[:, 4:]
    np.put_along_axis(bones, keep, 0, 1)
    bones /= bones.sum(1, keepdims=True)
    blend = lambda pick: share.T @ np.array([pick(m) for m in animal.masses])
    color = blend(lambda m: srgb(m[6]))
    return bones, color, blend(lambda m: m[7]), blend(lambda m: m[9]), blend(lambda m: m[10])


def sculpt(animal, faces_wanted, cell=0.03):
    points, faces = extract(animal, cell)
    mesh = bpy.data.meshes.new(animal.name)
    mesh.from_pydata(blender(points).tolist(), [], faces.tolist())
    obj = bpy.data.objects.new(animal.name, mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    # Spend triangles on the face, which is what a close-up shows.
    head = obj.vertex_groups.new(name='detail')
    away = np.linalg.norm(points - animal.focus, axis=1)
    for i, w in enumerate(np.clip((away - 0.16) / 0.55, 0.12, 1)):
        head.add([i], float(w), 'REPLACE')
    mod = obj.modifiers.new('d', 'DECIMATE')
    mod.ratio = faces_wanted / (2 * len(faces))
    mod.vertex_group = 'detail'
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier='d')
    obj.vertex_groups.clear()
    mesh = obj.data
    co = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get('co', co)
    p = game(co.reshape(-1, 3))
    p -= animal.normal(p) * animal.surface(p)[:, None]
    bones, color, hair, wool, rough = influence(animal, p)
    if animal.paint:
        skull = bones[:, [BONES.index(b) for b in ('head', 'earL', 'earR')]].sum(1)
        color, hair = animal.paint(animal.adult(p, skull), animal.normal(p), color, hair)
    # Hair parts around the eyes; the skin there is a shade darker.
    for at, radius in animal.lids:
        d = np.linalg.norm(p - at, axis=1) / radius
        hair = np.minimum(hair, 0.012 + np.clip(d - 1.25, 0, None) * 0.05)
        color = color * (1 - 0.42 * np.clip(1.75 - d, 0, 1))[:, None]
    verts = [p]
    data = [np.concatenate([color, hair[:, None] / FUR, rough[:, None], wool[:, None], bones], 1)]
    tris = [np.array([poly.vertices[:] for poly in mesh.polygons])]
    bpy.data.objects.remove(obj)
    base = len(p)
    for q, f, c, r, bone in animal.details:
        w = np.zeros((len(q), len(BONES)))
        w[:, BONES.index(bone)] = 1
        verts.append(q)
        data.append(np.concatenate([c, np.zeros((len(q), 1)), np.full((len(q), 1), r), np.zeros((len(q), 1)), w], 1))
        tris.append(f + base)
        base += len(q)
    return np.concatenate(verts), np.concatenate(data), np.concatenate(tris)


# --- eyes, noses, mouths ----------------------------------------------------
def dome(radius, look, at, paint, rings=9, sides=18, cover=math.pi, squash=(1, 1, 1), roll=0.0):
    """A sphere whose pole faces `look`; paint(angle from the pole) > colour."""
    look = np.array(look, float) / np.linalg.norm(look)
    side = np.cross((0, 1, 0), look)
    side /= np.linalg.norm(side)
    up = np.cross(look, side)
    pts, col, tri = [], [], []
    for i in range(rings + 1):
        a = cover * i / rings
        for j in range(sides):
            b = math.tau * j / sides
            x, y = math.sin(a) * math.cos(b) * squash[0], math.sin(a) * math.sin(b) * squash[1]
            pts.append(at + radius * (side * x + up * y + look * math.cos(a) * squash[2]))
            col.append(paint(a, b))
            if i:
                k, n = (i - 1) * sides + j, (i - 1) * sides + (j + 1) % sides
                tri += [(k, k + sides, n), (n, k + sides, n + sides)]
    return np.array(pts), np.array(tri), np.array(col)


def eyes(an, center, angle, radius, iris='#24160f', lid='#8a6f55', droop=0.34, pupil=0.62, light=True, sink=0.6):
    """Round, calm, slightly heavy-lidded. The lid is the whole expression."""
    ink, white = srgb('#0a0706'), srgb('#ffffff')
    center, radius = an.at(center), radius * an.big * 1.25
    for s in (1, -1):
        d = np.array([angle[0] * s, angle[1], angle[2]], float)
        skin, d = an.cast(center, d)
        an.lids.append((skin, radius))
        c = skin - d * radius * sink
        look = d * (0.86, 0.6, 1) + (0, 0.05, 0.1)
        look /= np.linalg.norm(look)
        hue = srgb(iris)

        def paint(a, b):
            if a < pupil:
                return ink
            if a < 1.08:
                rim = (a - pupil) / (1.08 - pupil)
                return hue * (0.62 + 0.75 * max(0, -math.sin(b))) * (1 - 0.55 * rim ** 3)
            return ink * 1.6
        an.details.append((*dome(radius, look, c, paint, 11, 20, 1.9), 0.09, 'head'))
        # Upper lid: a slightly larger cap tilted down over the eyeball.
        side = np.cross((0, 1, 0), look)
        up = np.cross(look, side / np.linalg.norm(side))
        cap = up * math.cos(droop) + look * math.sin(droop)
        shade = srgb(lid)
        an.details.append((*dome(radius * 1.05, cap, c, lambda a, b: shade * (0.62 if a > 1.12 else 1), 7, 18, 1.02), 0.7, 'head'))
        if light:
            g = c + (look + up * 0.36 + np.array([0.2, 0, 0])) / np.linalg.norm(look + up * 0.36) * radius * 0.96
            an.details.append((*dome(radius * 0.17, look, g, lambda a, b: white * 1.0, 4, 8), 0.3, 'head'))


def nose(an, center, direction, size, color, squash=(1.2, 0.8, 0.7), rough=0.3):
    center, size = an.at(center), size * an.big
    p, d = an.cast(center, direction)
    an.details.append((*dome(size, d, p - d * size * 0.25, lambda a, b: srgb(color) * (1.0 if math.sin(b) > -0.4 else 0.7), 7, 14, 1.7, squash), rough, 'head'))
    return p


def nostrils(an, center, direction, spread, size, color='#2b1a18', lift=0.0):
    center, size = an.at(center), size * an.big
    for s in (1, -1):
        p, d = an.cast(center, (direction[0] + spread * s, direction[1] + lift, direction[2]))
        an.details.append((*dome(size, d, p - d * size * 0.45, lambda a, b: srgb(color), 4, 10, 1.6, (0.8, 1.25, 0.7)), 0.5, 'head'))


def crease(an, center, path, width, color, bone='head', rough=0.8):
    """A thin line pressed on the skin: mouths, never a smile."""
    center = an.at(center)
    pts = []
    for d in path:
        p, n = an.cast(center, d)
        pts.append((p, n))
    q, tri = [], []
    for i, (p, n) in enumerate(pts):
        t = pts[min(i + 1, len(pts) - 1)][0] - pts[max(i - 1, 0)][0]
        t /= np.linalg.norm(t)
        o = np.cross(n, t)
        w = width * (0.35 if i in (0, len(pts) - 1) else 1)
        q += [p + o * w, p + n * width * 0.7, p - o * w]
        if i:
            k = i * 3
            for a in (0, 1):
                tri += [(k + a - 3, k + a, k + a - 2), (k + a - 2, k + a, k + a + 1)]
    q, tri = np.array(q), np.array(tri)
    an.details.append((q, tri, np.tile(srgb(color), (len(q), 1)), rough, bone))


def muzzle_mouth(an, c, drop, width, line, w=0.008):
    crease(an, c, [(x * width, drop - 0.1 * abs(x), 1) for x in np.linspace(-1, 1, 9)], w, line)


# --- species ---------------------------------------------------------------
def llama():
    a = Animal('llama')
    wool, face, tan, hoof = '#f0e4cf', '#e9d6ba', '#c79f6e', '#4b3a31'
    a.focus = np.array([0, 2.05, 0.86])
    a.pivots |= {'body': (0, 1.05, 0), 'neck': (0, 1.22, 0.42), 'head': (0, 1.98, 0.74), 'earL': (0.1, 2.24, 0.7),
                 'earR': (-0.1, 2.24, 0.7), 'tail': (0, 1.2, -0.62)}
    a.limb('body', (0, 1.06, -0.36), (0, 1.09, 0.3), 0.43, 0.42, wool, 0.2, 0.2, 0.75)
    a.ball('body', (0, 0.93, 0.02), (0.4, 0.36, 0.52), wool, 0.2, 0.2, 0.75)
    a.limb('neck', (0, 1.18, 0.4), (0, 1.62, 0.63), 0.31, 0.22, wool, 0.17, 0.2, 0.7)
    a.limb('neck', (0, 1.62, 0.63), (0, 2.0, 0.74), 0.22, 0.2, wool, 0.15, 0.12, 0.6)
    a.ball('head', (0, 2.1, 0.8), (0.245, 0.235, 0.255), face, 0.07, 0.1, 0.3)
    a.ball('head', (0, 2.27, 0.73), (0.2, 0.14, 0.18), wool, 0.2, 0.08, 0.9)
    a.limb('head', (0, 2.04, 0.94), (0, 1.99, 1.12), 0.15, 0.115, face, 0.022, 0.1)
    a.ball('head', (0, 1.98, 1.15), (0.115, 0.085, 0.085), '#b99a7d', 0.012, 0.06)
    a.both('ball', 'head', (0.055, 1.945, 1.17), (0.066, 0.052, 0.06), '#c6a98b', 0.012, 0.03)
    a.both('limb', 'ear', (0.13, 2.26, 0.7), (0.2, 2.47, 0.69), 0.05, 0.068, face, 0.045, 0.05, flat=(1, 1, 0.62))
    a.both('limb', 'ear', (0.2, 2.47, 0.69), (0.15, 2.68, 0.72), 0.066, 0.022, tan, 0.035, 0.05, flat=(1, 1, 0.62))
    a.ball('tail', (0, 1.2, -0.76), (0.14, 0.2, 0.13), wool, 0.22, 0.1, 0.8)
    a.leg('F', (0.2, 0.86, 0.33), (0.2, 0.46, 0.34), (0.2, 0.1, 0.34), (0.19, 0.1, 0.075), wool, 0.12, hoof, 0.095)
    a.leg('B', (0.21, 0.88, -0.4), (0.21, 0.48, -0.46), (0.21, 0.1, -0.4), (0.22, 0.1, 0.075), wool, 0.12, hoof, 0.095)
    a.young(1.22, 0.74)
    c = (0, 2.08, 0.84)
    eyes(a, c, (0.92, 0.12, 0.62), 0.062, '#2a170d', '#cdb290', 0.62)
    nostrils(a, (0, 1.99, 1.08), (0, 0.42, 1), 0.36, 0.019)
    muzzle_mouth(a, (0, 1.985, 1.1), -0.35, 1.1, '#5d4334', 0.007)

    def paint(p, n, color, hair):
        # A biscuit saddle and stockings, with uneven natural edges.
        patch = np.clip((hashed(p, 2.1) + 0.55 * (p[:, 2] < 0.1) - 0.86 + 0.22 * (p[:, 1] - 1.0)) * 5, 0, 1)
        patch *= (p[:, 1] < 1.62) * (p[:, 1] > 0.62)
        socks = np.clip((0.44 - p[:, 1]) * 6, 0, 0.6) * (p[:, 1] > 0.12)
        m = np.maximum(patch, socks)[:, None]
        return color * (1 - m) + srgb('#bd9061') * m, hair
    a.paint = paint
    a.sockets = {'muzzle': ('head', (0, 1.98, 1.3)), 'crown': ('head', (0, 2.5, 0.72)), 'chest': ('body', (0, 1.05, 0.72))}
    return a


def rabbit():
    a = Animal('rabbit')
    fur, belly, inner = '#b08a63', '#f1e5d3', '#e0a596'
    a.focus = np.array([0, 1.02, 0.56])
    a.pivots |= {'body': (0, 0.42, -0.18), 'neck': (0, 0.82, 0.22), 'head': (0, 0.95, 0.34), 'earL': (0.13, 1.27, 0.32),
                 'earR': (-0.13, 1.27, 0.32), 'tail': (0, 0.42, -0.72)}
    a.ball('body', (0, 0.56, -0.2), (0.45, 0.46, 0.53), fur, 0.15, 0.2)
    a.ball('body', (0, 0.6, 0.12), (0.35, 0.38, 0.34), belly, 0.17, 0.2)
    a.limb('neck', (0, 0.72, 0.14), (0, 0.9, 0.3), 0.32, 0.29, fur, 0.14, 0.2)
    a.ball('head', (0, 1.04, 0.42), (0.345, 0.325, 0.35), fur, 0.1, 0.12)
    a.both('ball', 'head', (0.17, 0.93, 0.56), (0.17, 0.16, 0.15), fur, 0.09, 0.09)
    a.both('ball', 'head', (0.068, 0.9, 0.72), (0.088, 0.078, 0.08), belly, 0.045, 0.05)
    a.ball('head', (0, 0.83, 0.68), (0.08, 0.06, 0.07), belly, 0.03, 0.05)
    a.both('limb', 'ear', (0.14, 1.26, 0.33), (0.2, 1.62, 0.22), 0.075, 0.105, fur, 0.05, 0.06, flat=(1, 1, 0.42))
    a.both('limb', 'ear', (0.2, 1.62, 0.22), (0.23, 2.0, 0.1), 0.104, 0.04, fur, 0.045, 0.06, flat=(1, 1, 0.42))
    a.ball('tail', (0, 0.46, -0.76), (0.15, 0.16, 0.14), belly, 0.17, 0.06)
    a.leg('F', (0.18, 0.48, 0.3), (0.18, 0.24, 0.36), (0.18, 0.09, 0.38), (0.13, 0.095, 0.085), fur, 0.06, belly, 0.1, hoof=False)
    a.leg('B', (0.33, 0.44, -0.3), (0.35, 0.2, -0.26), (0.34, 0.1, -0.1), (0.26, 0.14, 0.1), fur, 0.1, belly, 0.115, hoof=False)
    c = (0, 1.02, 0.44)
    eyes(a, c, (0.9, 0.14, 0.62), 0.082, '#3a1e10', '#94714f', 0.42)
    nose(a, (0, 0.95, 0.6), (0, 0.1, 1), 0.036, '#d58d82', (1.3, 0.9, 0.7), 0.42)
    crease(a, (0, 0.9, 0.6), [(0, y, 1) for y in (0.18, 0.04, -0.1, -0.24)], 0.006, '#7d5648')

    def paint(p, n, color, hair):
        ticking = (hashed(p, 9) - 0.5)[:, None] * 0.35
        ear = (p[:, 1] > 1.32) & (n[:, 2] > 0.35)
        color = color * (1 + ticking)
        color[ear] = srgb(inner)
        hair[ear] = 0.012
        ring = np.exp(-(np.linalg.norm(p - np.array([0, 0.9, 0.62]), axis=1) / 0.24) ** 4)[:, None] * 0.35
        return color * (1 - ring) + srgb(belly) * ring, hair
    a.paint = paint
    a.sockets = {'muzzle': ('head', (0, 0.93, 0.92)), 'crown': ('head', (0, 1.42, 0.4)), 'chest': ('body', (0, 0.62, 0.52))}
    return a


def deer():
    a = Animal('deer')
    coat, pale, dark, bone = '#a4622f', '#f2e2c8', '#5b3722', '#cbb290'
    a.focus = np.array([0, 1.86, 0.84])
    a.pivots |= {'body': (0, 1.16, 0), 'neck': (0, 1.28, 0.42), 'head': (0, 1.8, 0.72), 'earL': (0.15, 1.98, 0.7),
                 'earR': (-0.15, 1.98, 0.7), 'tail': (0, 1.3, -0.6)}
    a.limb('body', (0, 1.14, -0.34), (0, 1.16, 0.26), 0.385, 0.37, coat, 0.075, 0.2)
    a.ball('body', (0, 1.04, -0.02), (0.29, 0.29, 0.46), pale, 0.065, 0.12)
    a.limb('neck', (0, 1.24, 0.34), (0, 1.74, 0.66), 0.28, 0.18, coat, 0.065, 0.16)
    a.ball('head', (0, 1.89, 0.78), (0.215, 0.215, 0.25), coat, 0.045, 0.1)
    a.limb('head', (0, 1.83, 0.92), (0, 1.77, 1.13), 0.135, 0.09, coat, 0.025, 0.09)
    a.ball('head', (0, 1.735, 1.12), (0.085, 0.06, 0.09), pale, 0.02, 0.05)
    a.both('limb', 'ear', (0.17, 1.98, 0.7), (0.36, 2.09, 0.66), 0.05, 0.105, coat, 0.035, 0.05, flat=(1, 1, 0.45))
    a.both('limb', 'ear', (0.36, 2.09, 0.66), (0.54, 2.18, 0.64), 0.104, 0.025, coat, 0.03, 0.05, flat=(1, 1, 0.45))
    # Young antlers: one fork, bone rather than ornament.
    a.both('limb', 'head', (0.085, 2.06, 0.7), (0.15, 2.32, 0.6), 0.036, 0.028, bone, 0, 0.03, rough=0.6)
    a.both('limb', 'head', (0.15, 2.32, 0.6), (0.26, 2.56, 0.62), 0.028, 0.012, bone, 0, 0.02, rough=0.6)
    a.both('limb', 'head', (0.15, 2.32, 0.6), (0.13, 2.47, 0.76), 0.024, 0.01, bone, 0, 0.02, rough=0.6)
    a.limb('tail', (0, 1.32, -0.62), (0, 1.16, -0.74), 0.1, 0.05, pale, 0.12, 0.08)
    a.leg('F', (0.16, 0.98, 0.32), (0.16, 0.52, 0.34), (0.16, 0.1, 0.34), (0.15, 0.068, 0.048), coat, 0.03, dark, 0.078)
    a.leg('B', (0.18, 1.0, -0.4), (0.18, 0.55, -0.52), (0.18, 0.1, -0.42), (0.2, 0.072, 0.05), coat, 0.035, dark, 0.078)
    a.young(1.3, 0.72)
    c = (0, 1.88, 0.82)
    eyes(a, c, (0.95, 0.14, 0.52), 0.068, '#2b170c', '#7f4d28', 0.4)
    nose(a, (0, 1.78, 1.02), (0, 0.08, 1), 0.052, '#231815', (1.2, 0.85, 0.7), 0.22)
    muzzle_mouth(a, (0, 1.77, 1.06), -0.36, 1.0, '#4a2c1d', 0.006)

    def paint(p, n, color, hair):
        # The fawn's white spots are finer than the vertices: the game paints them.
        rump = np.clip((-0.6 - p[:, 2]) * 9, 0, 1) * (p[:, 1] > 0.85)
        throat = np.clip((n[:, 2] * 0.7 - n[:, 1] - 0.45) * 3, 0, 1) * (p[:, 1] > 1.35) * (p[:, 1] < 1.84)
        m = np.maximum(rump, throat * 0.8)[:, None]
        color = color * (1 - m) + srgb(pale) * m
        spine = np.exp(-(p[:, 0] / 0.07) ** 2) * (n[:, 1] > 0.5) * (p[:, 2] < 0.5) * 0.5
        color = color * (1 - spine[:, None]) + srgb(dark) * spine[:, None]
        ear = (np.abs(p[:, 0]) > 0.24) & (p[:, 1] > 1.9) & (n[:, 2] > 0.35)
        color[ear] = srgb('#e8c9b0')
        return color, hair
    a.paint = paint
    a.sockets = {'muzzle': ('head', (0, 1.77, 1.34)), 'crown': ('head', (0, 2.2, 0.72)), 'chest': ('body', (0, 1.16, 0.62))}
    return a


def hippo():
    a = Animal('hippo')
    hide, pink, dark = '#85727a', '#c99b93', '#5b4c55'
    a.focus = np.array([0, 0.95, 0.95])
    a.pivots |= {'body': (0, 0.8, -0.1), 'neck': (0, 0.86, 0.4), 'head': (0, 0.9, 0.6), 'earL': (0.24, 1.27, 0.66),
                 'earR': (-0.24, 1.27, 0.66), 'tail': (0, 0.95, -0.86)}
    a.limb('body', (0, 0.82, -0.36), (0, 0.84, 0.24), 0.57, 0.55, hide, 0, 0.3, rough=0.46)
    a.ball('body', (0, 0.64, -0.06), (0.55, 0.42, 0.66), pink, 0, 0.2, rough=0.5)
    a.limb('neck', (0, 0.88, 0.3), (0, 0.92, 0.6), 0.47, 0.4, hide, 0, 0.25, rough=0.46)
    a.ball('head', (0, 0.96, 0.78), (0.375, 0.34, 0.36), hide, 0, 0.16, rough=0.44)
    a.ball('head', (0, 0.8, 1.16), (0.41, 0.275, 0.3), hide, 0, 0.2, rough=0.42)
    a.ball('head', (0, 0.63, 1.1), (0.34, 0.15, 0.27), pink, 0, 0.1, rough=0.5)
    a.both('ball', 'head', (0.21, 1.0, 1.28), (0.125, 0.09, 0.11), hide, 0, 0.09, rough=0.4)
    a.both('ball', 'head', (0.23, 1.22, 0.8), (0.12, 0.1, 0.12), hide, 0, 0.09, rough=0.44)
    a.both('limb', 'ear', (0.27, 1.24, 0.62), (0.36, 1.38, 0.58), 0.055, 0.07, dark, 0.012, 0.05, flat=(1, 1, 0.6))
    a.limb('tail', (0, 0.96, -0.9), (0, 0.72, -1.0), 0.06, 0.03, dark, 0.03, 0.06, rough=0.6)
    a.leg('F', (0.33, 0.58, 0.3), (0.33, 0.32, 0.32), (0.33, 0.12, 0.33), (0.26, 0.195, 0.18), hide, 0, dark, 0.19, hoof=False, k=0.16)
    a.leg('B', (0.34, 0.58, -0.48), (0.34, 0.32, -0.5), (0.34, 0.12, -0.47), (0.28, 0.2, 0.18), hide, 0, dark, 0.19, hoof=False, k=0.16)
    eyes(a, (0, 1.12, 0.78), (0.92, 0.26, 0.62), 0.062, '#2a1a10', '#75636b', 0.5, sink=0.4)
    nostrils(a, (0, 0.92, 1.2), (0, 0.72, 0.85), 0.86, 0.034, '#3a272c')
    crease(a, (0, 0.72, 1.0), [(math.sin(t) * 1.0, -0.02 - 0.12 * abs(math.sin(t)) ** 2, math.cos(t)) for t in np.linspace(-1.5, 1.5, 17)], 0.011, '#51393f', rough=0.7)

    def paint(p, n, color, hair):
        blotch = np.clip((hashed(p, 5) - 0.62) * 4, 0, 0.35)[:, None]
        under = np.clip(-n[:, 1] * 0.6, 0, 0.5)[:, None]
        cheek = np.exp(-(np.linalg.norm(np.abs(p) - np.array([0.3, 1.1, 0.8]), axis=1) / 0.17) ** 2)[:, None] * 0.4
        color = color * (1 - blotch) + srgb(dark) * blotch
        m = np.maximum(under, cheek)
        return color * (1 - m) + srgb(pink) * m, hair
    a.paint = paint
    a.sockets = {'muzzle': ('head', (0, 0.76, 1.58)), 'crown': ('head', (0, 1.36, 0.8)), 'chest': ('body', (0, 0.8, 0.6))}
    return a


def camel():
    a = Animal('camel')
    coat, shag, face, pad = '#c1925b', '#7c5231', '#cda778', '#8c6a4a'
    a.focus = np.array([0, 2.06, 1.1])
    a.pivots |= {'body': (0, 1.16, -0.05), 'neck': (0, 1.18, 0.42), 'head': (0, 1.98, 0.98), 'earL': (0.13, 2.23, 0.9),
                 'earR': (-0.13, 2.23, 0.9), 'tail': (0, 1.28, -0.76)}
    a.limb('body', (0, 1.14, -0.48), (0, 1.16, 0.28), 0.38, 0.39, coat, 0.11, 0.2, 0.3)
    for z in (0.2, -0.42):
        a.limb('body', (0, 1.4, z), (0, 1.68, z - 0.03), 0.3, 0.19, coat, 0.12, 0.2, 0.4)
        a.ball('body', (0, 1.8, z - 0.04), (0.16, 0.13, 0.17), shag, 0.2, 0.1, 0.5)
    # The neck sinks before it rises: the S is what separates it from a llama.
    a.limb('neck', (0, 1.08, 0.46), (0, 1.16, 0.8), 0.27, 0.2, coat, 0.12, 0.18, 0.3)
    a.limb('neck', (0, 1.16, 0.8), (0, 1.92, 0.98), 0.2, 0.15, coat, 0.08, 0.14, 0.2)
    a.limb('neck', (0, 0.98, 0.74), (0, 1.66, 1.04), 0.09, 0.07, shag, 0.24, 0.08, 0.5)
    a.ball('head', (0, 2.06, 1.04), (0.215, 0.205, 0.25), face, 0.06, 0.1)
    a.ball('head', (0, 2.23, 0.96), (0.14, 0.09, 0.13), shag, 0.16, 0.07, 0.6)
    a.limb('head', (0, 2.0, 1.18), (0, 1.94, 1.42), 0.145, 0.12, face, 0.03, 0.1)
    a.both('ball', 'head', (0.045, 1.885, 1.49), (0.072, 0.075, 0.06), '#b98e63', 0.02, 0.04)
    a.ball('head', (0, 1.84, 1.4), (0.09, 0.05, 0.1), '#b98e63', 0.05, 0.05)
    a.both('limb', 'ear', (0.15, 2.2, 0.9), (0.24, 2.32, 0.85), 0.045, 0.05, face, 0.05, 0.05, flat=(1, 1, 0.6))
    a.limb('tail', (0, 1.32, -0.8), (0, 0.92, -0.9), 0.06, 0.05, coat, 0.06, 0.08)
    a.ball('tail', (0, 0.86, -0.9), (0.06, 0.1, 0.06), shag, 0.15, 0.06, 0.4)
    a.leg('F', (0.19, 0.98, 0.3), (0.2, 0.54, 0.34), (0.2, 0.12, 0.33), (0.19, 0.1, 0.076), coat, 0.07, pad, 0.13, hoof=False)
    a.leg('B', (0.2, 1.0, -0.5), (0.2, 0.56, -0.6), (0.2, 0.12, -0.5), (0.21, 0.1, 0.078), coat, 0.07, pad, 0.13, hoof=False)
    a.young(1.24, 0.72)
    c = (0, 2.06, 1.08)
    eyes(a, c, (0.94, 0.16, 0.52), 0.06, '#2c190d', '#a47d51', 0.72)
    nostrils(a, (0, 1.96, 1.36), (0, 0.46, 1), 0.38, 0.02, '#3b2519')
    muzzle_mouth(a, (0, 1.91, 1.4), -0.28, 1.2, '#5e4029', 0.008)

    def paint(p, n, color, hair):
        knee = np.exp(-((p[:, 1] - 0.55) / 0.09) ** 2)[:, None] * 0.35
        tone = (hashed(p, 3.2) - 0.5)[:, None] * 0.4
        return color * (1 + tone) * (1 - knee) + srgb(shag) * knee, hair
    a.paint = paint
    a.sockets = {'muzzle': ('head', (0, 1.92, 1.66)), 'crown': ('head', (0, 2.42, 0.98)), 'chest': ('body', (0, 1.1, 0.72))}
    return a


def sheep():
    a = Animal('sheep')
    wool, face, dark = '#efe8da', '#4b4039', '#2e2723'
    a.focus = np.array([0, 1.1, 0.8])
    a.pivots |= {'body': (0, 0.86, -0.1), 'neck': (0, 0.98, 0.38), 'head': (0, 1.1, 0.56), 'earL': (0.2, 1.2, 0.62),
                 'earR': (-0.2, 1.2, 0.62), 'tail': (0, 0.95, -0.72)}
    a.ball('body', (0, 0.88, -0.12), (0.5, 0.47, 0.62), wool, 0.25, 0.2, 1.0)
    a.ball('body', (0, 0.98, 0.16), (0.4, 0.4, 0.38), wool, 0.24, 0.2, 1.0)
    a.limb('neck', (0, 1.0, 0.34), (0, 1.12, 0.54), 0.27, 0.21, wool, 0.18, 0.14, 1.0)
    a.ball('head', (0, 1.13, 0.68), (0.21, 0.225, 0.24), face, 0.03, 0.08)
    a.ball('head', (0, 1.32, 0.56), (0.19, 0.13, 0.17), wool, 0.2, 0.07, 1.0)
    a.limb('head', (0, 1.06, 0.8), (0, 0.98, 0.95), 0.155, 0.115, face, 0.02, 0.09)
    a.both('limb', 'ear', (0.2, 1.2, 0.6), (0.4, 1.12, 0.58), 0.05, 0.085, face, 0.025, 0.05, flat=(1, 0.55, 1))
    a.both('limb', 'ear', (0.4, 1.12, 0.58), (0.5, 1.05, 0.58), 0.084, 0.03, face, 0.02, 0.05, flat=(1, 0.55, 1))
    a.ball('tail', (0, 0.9, -0.8), (0.12, 0.17, 0.11), wool, 0.2, 0.1, 1.0)
    a.leg('F', (0.22, 0.6, 0.22), (0.22, 0.34, 0.24), (0.22, 0.1, 0.24), (0.14, 0.078, 0.062), face, 0.025, dark, 0.085)
    a.leg('B', (0.23, 0.6, -0.42), (0.23, 0.34, -0.46), (0.23, 0.1, -0.42), (0.16, 0.08, 0.062), face, 0.025, dark, 0.085)
    a.young(1.2, 0.8)
    c = (0, 1.13, 0.72)
    eyes(a, c, (0.94, 0.16, 0.6), 0.06, '#a8762c', '#3b322c', 0.46, pupil=0.5)
    nostrils(a, (0, 1.0, 0.9), (0, 0.3, 1), 0.34, 0.019, '#1a1412')
    muzzle_mouth(a, (0, 0.99, 0.92), -0.32, 1.0, '#1d1613', 0.007)

    def paint(p, n, color, hair):
        tone = (hashed(p, 4.5) - 0.5)[:, None] * 0.2
        dirt = np.clip((0.62 - p[:, 1]) * 1.4, 0, 0.3)[:, None] * (hair[:, None] > 0.1)
        return color * (1 + tone) * (1 - dirt) + srgb('#a68c69') * dirt, hair
    a.paint = paint
    a.sockets = {'muzzle': ('head', (0, 0.99, 1.14)), 'crown': ('head', (0, 1.5, 0.6)), 'chest': ('body', (0, 0.92, 0.62))}
    return a


def cat():
    a = Animal('cat')
    coat, cream, dark, pink = '#a9a7ab', '#f3ede4', '#5d5b63', '#dc9c93'
    a.focus = np.array([0, 1.06, 0.62])
    a.pivots |= {'body': (0, 0.55, -0.2), 'neck': (0, 0.78, 0.24), 'head': (0, 0.92, 0.36), 'earL': (0.24, 1.32, 0.42),
                 'earR': (-0.24, 1.32, 0.42), 'tail': (0, 0.66, -0.68)}
    a.limb('body', (0, 0.62, -0.38), (0, 0.66, 0.06), 0.36, 0.36, coat, 0.18, 0.2)
    a.ball('body', (0, 0.62, 0.22), (0.34, 0.36, 0.28), cream, 0.26, 0.16, 0.2)
    a.limb('neck', (0, 0.78, 0.18), (0, 0.94, 0.34), 0.34, 0.32, cream, 0.24, 0.16, 0.2)
    a.ball('head', (0, 1.08, 0.48), (0.4, 0.345, 0.33), coat, 0.11, 0.1)
    a.both('ball', 'head', (0.235, 0.97, 0.52), (0.19, 0.17, 0.2), coat, 0.17, 0.09, 0.15)
    a.both('ball', 'head', (0.062, 0.955, 0.79), (0.088, 0.068, 0.068), cream, 0.035, 0.05)
    a.ball('head', (0, 0.885, 0.76), (0.075, 0.055, 0.06), cream, 0.03, 0.04)
    a.both('limb', 'ear', (0.23, 1.32, 0.46), (0.3, 1.5, 0.44), 0.115, 0.075, coat, 0.06, 0.06, flat=(1, 1, 0.5))
    a.both('limb', 'ear', (0.3, 1.5, 0.44), (0.33, 1.63, 0.43), 0.075, 0.018, coat, 0.05, 0.05, flat=(1, 1, 0.5))
    a.limb('tail', (0, 0.68, -0.66), (0.08, 0.86, -0.98), 0.09, 0.13, coat, 0.2, 0.1)
    a.limb('tail', (0.08, 0.86, -0.98), (0.14, 1.2, -1.04), 0.13, 0.1, coat, 0.24, 0.1)
    a.ball('tail', (0.14, 1.27, -0.98), (0.09, 0.1, 0.1), dark, 0.2, 0.08)
    a.leg('F', (0.21, 0.5, 0.22), (0.21, 0.28, 0.26), (0.21, 0.1, 0.27), (0.16, 0.125, 0.115), coat, 0.08, cream, 0.13, hoof=False)
    a.leg('B', (0.24, 0.5, -0.42), (0.25, 0.27, -0.45), (0.25, 0.1, -0.38), (0.22, 0.135, 0.115), coat, 0.1, cream, 0.13, hoof=False)
    c = (0, 1.05, 0.52)
    eyes(a, c, (0.5, 0.18, 1), 0.098, '#8fae4c', '#85838a', 0.5, pupil=0.5, sink=0.62)
    nose(a, (0, 1.0, 0.7), (0, 0.08, 1), 0.034, pink, (1.35, 0.9, 0.7), 0.4)
    crease(a, (0, 0.95, 0.68), [(-0.75, -0.28, 1), (-0.4, -0.34, 1), (-0.12, -0.2, 1), (0, 0.0, 1), (0.12, -0.2, 1), (0.4, -0.34, 1), (0.75, -0.28, 1)], 0.007, '#6f5450')

    def paint(p, n, color, hair):
        wave = np.sin(p[:, 2] * 21 + 2.4 * np.sin(p[:, 1] * 5) + 2 * hashed(p, 3))
        bands = np.clip(wave - 0.15, 0, 1) * (n[:, 1] > -0.2) * (p[:, 2] < 0.12) * 0.75
        brow = np.clip(np.cos(p[:, 0] * 34) - 0.25, 0, 1) * (p[:, 1] > 1.22) * (p[:, 1] < 1.45) * (n[:, 2] > 0) * 0.8
        m = np.maximum(bands, brow)[:, None] * 0.62
        belly = np.clip((-n[:, 1] - 0.35) * 2.5, 0, 0.9)[:, None] * (p[:, 1] < 0.9)[:, None]
        color = color * (1 - m) + srgb(dark) * m
        color = color * (1 - belly) + srgb(cream) * belly
        ear = (p[:, 1] > 1.36) & (n[:, 2] > 0.45) & (np.abs(np.abs(p[:, 0]) - 0.29) < 0.055)
        color[ear], hair[ear] = srgb('#e6b1a4'), 0.02
        mask = np.exp(-(np.linalg.norm(p - np.array([0, 0.9, 0.78]), axis=1) / 0.2) ** 4)[:, None]
        return color * (1 - mask) + srgb(cream) * mask, hair
    a.paint = paint
    a.sockets = {'muzzle': ('head', (0, 0.96, 1.02)), 'crown': ('head', (0, 1.5, 0.48)), 'chest': ('body', (0, 0.62, 0.56))}
    return a


HERD = {f.__name__: f for f in (llama, rabbit, deer, hippo, camel, sheep, cat)}


# --- export ------------------------------------------------------------------
def material():
    m = bpy.data.materials.new('Coat')
    m.use_nodes = True
    nodes, links = m.node_tree.nodes, m.node_tree.links
    shader = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    color = nodes.new('ShaderNodeVertexColor')
    color.layer_name = 'Coat'
    links.new(color.outputs['Color'], shader.inputs['Base Color'])
    shader.inputs['Roughness'].default_value = 0.85
    return m


def build(animal, coat):
    p, data, tris = sculpt(animal, 5200 if animal.name != 'deer' else 7200)
    mesh = bpy.data.meshes.new(animal.name)
    mesh.from_pydata(blender(p).tolist(), [], tris.tolist())
    mesh.validate(verbose=False)
    mesh.shade_smooth()
    col = mesh.color_attributes.new('Coat', 'FLOAT_COLOR', 'POINT')
    col.data.foreach_set('color', np.clip(data[:, :4], 0, 1).ravel())
    mesh.color_attributes.active_color = col
    loop = np.empty(len(mesh.loops), int)
    mesh.loops.foreach_get('vertex_index', loop)
    uv = mesh.uv_layers.new(name='Surface')
    # glTF stores V from the top; undo that here so the game reads it verbatim.
    uv.data.foreach_set('uv', np.stack([data[loop, 4], 1 - data[loop, 5]], 1).ravel())
    mesh.materials.append(coat)
    obj = bpy.data.objects.new(animal.name, mesh)
    bpy.context.collection.objects.link(obj)
    for i, bone in enumerate(BONES):
        g = obj.vertex_groups.new(name=bone)
        for v in np.where(data[:, 6 + i] > 0.004)[0]:
            g.add([int(v)], float(data[v, 6 + i]), 'REPLACE')
    arm = bpy.data.armatures.new(animal.name + '_rig')
    rig = bpy.data.objects.new(animal.name + '_rig', arm)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    # Every joint keeps the world axes at rest, so a pose is one local rotation.
    for bone in BONES:
        b = arm.edit_bones.new(bone)
        b.head = Vector(blender(np.array(animal.pivots[bone], float)))
        b.tail = b.head + Vector((0, 0, 0.12))
        b.roll = 0
        if bone in PARENT:
            b.parent = arm.edit_bones[PARENT[bone]]
    bpy.ops.object.mode_set(mode='OBJECT')
    obj.parent = rig
    obj.modifiers.new('Armature', 'ARMATURE').object = rig
    for name, (bone, at) in animal.sockets.items():
        at = animal.at(at) if bone == 'head' else animal.lower(at) if animal.big != 1 else at
        e = bpy.data.objects.new(f'socket_{name}_{animal.name}', None)
        bpy.context.collection.objects.link(e)
        e.empty_display_size = 0.1
        e.parent, e.parent_type, e.parent_bone = rig, 'BONE', bone
        bpy.context.view_layer.update()
        e.matrix_world = Matrix.Translation(Vector(blender(np.array(at, float))))
    print(f'{animal.name}: {len(p)} vertices, {len(tris)} triangles')
    return obj, rig


def preview(folder, name, target, distance):
    scene = bpy.context.scene
    cam = bpy.data.cameras.new('c')
    cam.lens = 70
    eye = bpy.data.objects.new('c', cam)
    scene.collection.objects.link(eye)
    t = Vector(blender(np.array(target, float)))
    eye.location = t + Vector(blender(np.array([0.62, 0.34, 0.86]) * distance))
    eye.rotation_euler = (t - eye.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = eye
    scene.render.resolution_x = scene.render.resolution_y = 640
    scene.render.filepath = str(Path(folder) / f'{name}.png')
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(eye)


def main():
    out, *rest = sys.argv[sys.argv.index('--') + 1:]
    folder = rest[0] if rest else None
    chosen = rest[1:] or list(HERD)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    coat = material()
    built = []
    for name in chosen:
        animal = HERD[name]()
        built.append((animal, *build(animal, coat)))
    bpy.ops.export_scene.gltf(filepath=str(Path(out).resolve()), export_format='GLB', export_yup=True, export_skins=True,
                              export_animations=False, export_vertex_color='ACTIVE', export_all_vertex_colors=False,
                              export_def_bones=False, export_rest_position_armature=True, export_materials='EXPORT')
    if not folder:
        return
    scene = bpy.context.scene
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND').inputs[0].default_value = (0.75, 0.82, 0.9, 1)
    scene.world = world
    sun = bpy.data.objects.new('s', bpy.data.lights.new('s', 'SUN'))
    sun.data.energy = 3
    sun.rotation_euler = (0.7, 0.2, 0.5)
    scene.collection.objects.link(sun)
    scene.render.engine = 'BLENDER_EEVEE'
    scene.view_settings.view_transform = 'Standard'
    for animal, obj, rig in built:
        for _, o, _ in built:
            o.hide_render = o is not obj
        preview(folder, animal.name, (0, 1.15, 0.1), 7.4)


main()
