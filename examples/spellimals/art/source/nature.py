"""Grow and build the scenery of the six Spellimals habitats.

    blender -b --factory-startup -P art/source/nature.py -- art/nature.glb [preview.png]

A prop is a function that adds parts to one mesh. Everything is in game space
(x right, y up, z towards the viewer) and stands on y = 0. Contract read by
../../habitats.ts:
  COLOR_0.rgb  linear colour       COLOR_0.a    how far the wind moves it, 0..1
  TEXCOORD_0.x roughness           TEXCOORD_0.y sway phase
"""
import math
import sys
from pathlib import Path

import bpy
import numpy as np

rng = np.random.default_rng(7)


def srgb(code):
    c = np.array([int(code[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def frame(d):
    """Two directions across `d`."""
    d = unit(d)
    a = unit(np.cross(d, (0, 1, 0) if abs(d[1]) < 0.9 else (1, 0, 0)))
    return a, np.cross(d, a)


def noise(p, scale, seed=0.0):
    q = np.asarray(p) * scale + seed
    i = np.floor(q)
    f = q - i
    f = f * f * (3 - 2 * f)
    out = 0
    for c in np.ndindex(2, 2, 2):
        n = np.sin((i + c) @ np.array([127.1, 311.7, 74.7])) * 43758.5453
        out = out + np.prod(np.where(np.array(c) == 1, f, 1 - f), axis=-1) * (n - np.floor(n))
    return out


class Prop:
    def __init__(self):
        self.parts = []
        self.count = 0

    def add(self, points, tris, color, normals=None, sway=0.0, rough=0.9, phase=0.0):
        points, tris = np.asarray(points, float), np.asarray(tris, int)
        n = len(points)
        if normals is None:
            normals = np.zeros((n, 3))
            f = np.cross(points[tris[:, 1]] - points[tris[:, 0]], points[tris[:, 2]] - points[tris[:, 0]])
            for i in range(3):
                np.add.at(normals, tris[:, i], f)
        wide = lambda v, w: np.broadcast_to(np.asarray(v, float).reshape(-1, w) if np.ndim(v) else v, (n, w))
        self.parts.append((points, tris + self.count, unit(normals), wide(color, 3), wide(sway, 1), wide(rough, 1), wide(phase, 1)))
        self.count += n

    # --- shapes ---
    def tube(self, path, radii, color, sides=8, sway=0.0, rough=0.9, grain=0.0, cap=True):
        path, radii = np.asarray(path, float), np.broadcast_to(radii, len(path))
        pts, tri = [], []
        for i, (p, r) in enumerate(zip(path, radii)):
            a, b = frame(path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)])
            t = np.arange(sides) * math.tau / sides
            pts.append(p + r * (np.cos(t)[:, None] * a + np.sin(t)[:, None] * b))
            if i:
                k = np.arange(sides)
                n = (k + 1) % sides
                o = (i - 1) * sides
                tri += [np.stack([o + k, o + n, o + k + sides], 1), np.stack([o + n, o + n + sides, o + k + sides], 1)]
        pts = np.concatenate(pts)
        if cap:
            pts = np.concatenate([pts, path[-1:]])
            k = np.arange(sides) + (len(path) - 1) * sides
            tri.append(np.stack([k, np.roll(k, -1), np.full(sides, len(pts) - 1)], 1))
        c = np.broadcast_to(color, (len(pts), 3)) * (1 + grain * (noise(pts * (9, 1.6, 9), 2.4)[:, None] * 2 - 1))
        self.add(pts, np.concatenate(tri), c, sway=np.repeat(np.broadcast_to(sway, len(path)), sides).tolist() + [np.broadcast_to(sway, len(path))[-1]] * cap, rough=rough)

    def box(self, center, size, color, turn=0.0, tilt=0.0, grain=0.25, rough=0.9, worn=0.0):
        """A plank with its own colour per face corner, so edges stay crisp."""
        c, s, ct, st = math.cos(turn), math.sin(turn), math.cos(tilt), math.sin(tilt)
        tone = 1 + grain * (rng.random() - 0.5)
        for axis in range(3):
            for sign in (1, -1):
                u, w = (axis + 1) % 3, (axis + 2) % 3
                q = np.zeros((4, 3))
                q[:, axis] = sign * 0.5
                q[:, u] = np.array([-1, 1, 1, -1]) * 0.5
                q[:, w] = np.array([-1, -1, 1, 1]) * 0.5
                q = q * size * (1 + worn * (rng.random((4, 3)) - 0.5))
                q = np.stack([q[:, 0] * ct - q[:, 1] * st, q[:, 0] * st + q[:, 1] * ct, q[:, 2]], 1)
                q = np.stack([c * q[:, 0] + s * q[:, 2], q[:, 1], -s * q[:, 0] + c * q[:, 2]], 1) + center
                t = [(0, 1, 2), (0, 2, 3)] if sign > 0 else [(0, 2, 1), (0, 3, 2)]
                self.add(q, t, np.asarray(color) * tone * (1 + 0.18 * (rng.random((4, 1)) - 0.5)), rough=rough)

    def blades(self, base, tip, width, color, tipcolor, sway=1.0, steps=3, bend=0.0, normal=None, rough=0.8, shape=None):
        """One ribbon: a grass blade, a petal or a leaf."""
        base, tip = np.asarray(base, float), np.asarray(tip, float)
        a, b = frame(tip - base)
        turn = rng.random() * math.tau
        side = a * math.cos(turn) + b * math.sin(turn) if normal is None else unit(np.cross(tip - base, normal))
        up = np.cross(side, unit(tip - base)) if normal is None else np.asarray(normal, float)
        t = np.linspace(0, 1, steps + 1)
        w = width * ((1 - t) ** 0.7 if shape is None else shape(t))
        mid = base + (tip - base) * t[:, None] + up * (np.sin(t * math.pi) * bend)[:, None]
        pts = np.concatenate([mid - side * w[:, None] / 2, mid + side * w[:, None] / 2])
        n = steps + 1
        tri = [x for i in range(steps) for x in ((i, i + n, i + 1), (i + 1, i + n, i + n + 1))]
        col = np.tile(np.asarray(color) * (1 - t[:, None]) + np.asarray(tipcolor) * t[:, None], (2, 1))
        self.add(pts, tri, col, np.tile(unit(up * 0.6 + np.array([0, 0.8, 0])), (2 * n, 1)), np.tile(t * sway, 2), rough, rng.random())

    def leaves(self, center, radii, count, size, colors, sway=0.35, droop=0.3, hollow=0.55, flat=0.0):
        """Loose foliage. Normals follow the crown, which is what makes many
        flat leaves light up as one soft volume."""
        d = unit(rng.normal(size=(count, 3)))
        r = hollow + (1 - hollow) * rng.random((count, 1)) ** 0.5
        at = np.asarray(center) + d * r * radii * (1 + 0.22 * (noise(d * 2.0, 1.7, center[0] * 3.1)[:, None] - 0.5))
        out = unit(d / np.asarray(radii))
        spin = unit(rng.normal(size=(count, 3)) + out * 0.9)
        side = unit(np.cross(spin, rng.normal(size=(count, 3))))
        long = unit(np.cross(side, spin) - np.array([0, droop, 0]))
        s = size * (0.7 + 0.6 * rng.random((count, 1)))
        pts = np.stack([at - long * s, at + side * s * 0.52, at + long * s, at - side * s * 0.52], 1).reshape(-1, 3)
        k = np.arange(count)[:, None] * 4
        tri = np.concatenate([k + (0, 1, 2), k + (0, 2, 3)])
        palette = np.array([srgb(c) for c in colors])
        col = palette[rng.integers(len(palette), size=count)]
        # Deep and low leaves sit in the crown's own shade.
        shade = 0.55 + 0.45 * np.clip((r - hollow) / (1 - hollow) * 0.55 + (d[:, 1:2] + 1) * 0.32, 0, 1)
        col = np.repeat(col * shade * (0.85 + 0.3 * rng.random((count, 1))), 4, 0)
        n = np.repeat(unit(out + np.array([0, 0.25, 0]) + 0.25 * spin * (1 - flat)), 4, 0)
        self.add(pts, tri, col, n, np.repeat(np.full(count, sway), 4), 0.75, np.repeat(rng.random(count), 4))

    def stone(self, center, size, color, seed, rings=7, sides=11, rough=0.93, moss=None):
        a = np.linspace(0, math.pi, rings + 1)
        t = np.arange(sides) * math.tau / sides
        d = np.stack([np.outer(np.sin(a), np.cos(t)), np.outer(np.cos(a), np.ones(sides)), np.outer(np.sin(a), np.sin(t))], -1).reshape(-1, 3)
        r = 0.72 + 0.4 * noise(d, 1.5, seed) + 0.14 * noise(d, 4, seed)
        # Broken planes: clip the ball by a few random flats.
        for n in unit(np.random.default_rng(int(seed * 10)).normal(size=(7, 3))):
            r = np.minimum(r, 0.78 / np.maximum(d @ n, 0.05))
        p = d * r[:, None] * size + center
        tri = []
        for i in range(rings):
            for j in range(sides):
                k, n = i * sides + j, i * sides + (j + 1) % sides
                tri += [(k, n, k + sides), (n, n + sides, k + sides)]
        c = np.asarray(color) * (0.72 + 0.5 * noise(p, 5, seed) + 0.16 * noise(p, 21, seed))[:, None]
        if moss is not None:
            m = np.clip((d[:, 1] + noise(p, 4, seed + 9) - 0.95) * 3, 0, 0.9)[:, None]
            c = c * (1 - m) + np.asarray(moss) * m
        self.add(p, tri, c, rough=rough)


def bark(prop, height, radius, lean, color, limbs, sides=9):
    """A trunk and the ends of its limbs, where crowns grow."""
    t = np.linspace(0, 1, 7)
    path = np.stack([lean[0] * t ** 1.6 + 0.05 * np.sin(t * 5), height * t, lean[1] * t ** 1.4 + 0.05 * np.cos(t * 4)], 1)
    prop.tube(path, radius * (1 - 0.62 * t) * (1 + 0.7 * np.exp(-t * 14)), color, sides, sway=t * 0.05, grain=0.5)
    ends = [path[-1]]
    for angle, start, length, rise in limbs:
        a = path[0] + np.array([np.interp(start, t, path[:, i]) for i in range(3)])
        b = a + np.array([math.cos(angle) * length, rise, math.sin(angle) * length])
        m = (a + b) / 2 + np.array([0, -0.12 * length, 0])
        prop.tube([a, m, b], [radius * 0.42, radius * 0.3, radius * 0.12], color, 6, sway=[0.03, 0.08, 0.15], grain=0.4)
        ends.append(b)
    return ends


# --- props -----------------------------------------------------------------
def tree(colors, count=1150, trunk='#5d4835', size=0.13, spread=1.0):
    p = Prop()
    ends = bark(p, 2.5, 0.17, (0.12, -0.08), srgb(trunk), [(0.5, 0.55, 1.0 * spread, 0.75), (2.4, 0.6, 0.95 * spread, 0.8), (4.3, 0.5, 1.05 * spread, 0.6), (5.6, 0.7, 0.7, 0.75)])
    for i, e in enumerate(ends):
        big = 1.12 if i == 0 else 0.82
        p.leaves(e + np.array([0, 0.32, 0]), np.array([0.98, 0.78, 0.98]) * big, int(count / 4.4 * big), size, colors)
    return p


def tree_autumn():
    return tree(['#c9702b', '#d98f36', '#b4501f', '#dfab4b', '#9c3d1c', '#c2832f'])


def tree_amber():
    return tree(['#d9a53e', '#e2b950', '#c98f2f', '#b98a38', '#a8a044'], 1000, '#6a5a48', 0.12, 0.85)


def tree_green():
    return tree(['#5f8a35', '#6f9a3e', '#4d7a30', '#83a648', '#5a8238'], 1200, '#5b4a38', 0.12, 1.1)


def conifer():
    p = Prop()
    bark(p, 3.7, 0.15, (0.02, 0.03), srgb('#4c3a2d'), [])
    dark, light, snow = srgb('#2c4a3a'), srgb('#476a50'), srgb('#edf3fa')
    for y in np.linspace(0.65, 3.75, 13):
        reach = (3.95 - y) * 0.37 + 0.06
        for k in range(13):
            a = k / 13 * math.tau + y * 5.1 + rng.random() * 0.3
            r = reach * (0.82 + 0.3 * rng.random())
            d = np.array([math.cos(a), 0, math.sin(a)])
            tip = d * r + np.array([0, y - 0.32 * r - 0.05, 0])
            base = d * 0.03 + np.array([0, y + 0.12, 0])
            load = np.clip(0.35 + 0.9 * rng.random(), 0, 1)
            p.blades(base, tip, 0.4 * reach + 0.12, dark, light, 0.2, 4, 0.07, (0, 1, 0), shape=lambda t: np.sin(np.clip(t * 0.9 + 0.1, 0, 1) * math.pi) ** 0.8)
            # Snow lies on the bough, short of its tip.
            up = np.array([0, 0.035, 0])
            p.blades(base + up, base + (tip - base) * 0.93 + up, (0.4 * reach + 0.12) * 0.72 * load, snow * 0.92, snow, 0.2, 4, 0.085, (0, 1, 0), 0.7, shape=lambda t: np.sin(np.clip(t * 0.9 + 0.08, 0, 1) * math.pi) ** 0.7)
    return p


def rock():
    p = Prop()
    p.stone((0, 0.2, 0), (0.62, 0.46, 0.52), srgb('#8c867b'), 1.3, 9, 14)
    return p


def rock_flat():
    p = Prop()
    p.stone((0, 0.1, 0), (0.7, 0.26, 0.5), srgb('#8f8a80'), 5.1, 8, 14)
    p.stone((0.55, 0.05, 0.3), (0.24, 0.15, 0.2), srgb('#7f7a72'), 8.4, 6, 9)
    return p


def pebble():
    p = Prop()
    p.stone((0, 0.03, 0), (0.11, 0.07, 0.09), srgb('#a49c8f'), 2.2, 5, 8, 0.7)
    return p


def flower(petals, heart, height, count, spread, size, petal_count=8, cup=0.2):
    p = Prop()
    stem = srgb('#6d8c3f')
    for i in range(count):
        a, r = rng.random() * math.tau, spread * math.sqrt(rng.random())
        base = np.array([math.cos(a) * r, 0, math.sin(a) * r])
        h = height * (0.7 + 0.5 * rng.random())
        top = base + np.array([rng.normal() * 0.05, h, rng.normal() * 0.05])
        p.blades(base, top, 0.022, stem * 0.7, stem, 0.7, 3, 0.02)
        for _ in range(2):
            b = rng.random() * math.tau
            p.blades(base, base + np.array([math.cos(b) * 0.09, h * 0.5, math.sin(b) * 0.09]), 0.035, stem * 0.6, stem, 0.4, 2, 0.02)
        look = unit(np.array([rng.normal() * 0.3, 1, 0.35 + rng.normal() * 0.2]))
        u, v = frame(look)
        color = srgb(petals[rng.integers(len(petals))])
        s = size * (0.8 + 0.4 * rng.random())
        for k in range(petal_count):
            b = k / petal_count * math.tau
            d = u * math.cos(b) + v * math.sin(b) + look * cup
            p.blades(top, top + unit(d) * s, s * 5.2 / petal_count, color * 0.72, color, 0.0, 2, 0.0, look, shape=lambda t: np.array([0.35, 1.0, 0.45]))
            # The whole head moves with the end of its stem.
            q = p.parts[-1]
            p.parts[-1] = (*q[:4], np.full_like(q[4], 0.7), *q[5:])
        p.stone(top + look * 0.006, (s * 0.26,) * 3, srgb(heart), 3.0 + i, 3, 6)
        q = p.parts[-1]
        p.parts[-1] = (*q[:4], np.full_like(q[4], 0.7), *q[5:])
    return p


def daisy():
    return flower(['#fbf8ef', '#fdfaf3', '#f6efe0'], '#e0a92c', 0.24, 7, 0.24, 0.058, 9)


def poppy():
    return flower(['#dd5a3a', '#e26e46', '#d24a37'], '#3b2a22', 0.32, 5, 0.26, 0.07, 5, 0.75)


def cornflower():
    return flower(['#6f7fd0', '#8b8fdc', '#a58fd6'], '#4a4a86', 0.28, 7, 0.25, 0.05, 8, 0.5)


def reeds():
    p = Prop()
    low, high, head = srgb('#5f7440'), srgb('#a9a761'), srgb('#6b4428')
    for i in range(46):
        a, r = rng.random() * math.tau, 0.34 * math.sqrt(rng.random())
        base = np.array([math.cos(a) * r, -0.1, math.sin(a) * r])
        h = 0.85 + 0.75 * rng.random()
        lean = np.array([math.cos(a), 0, math.sin(a)]) * (0.1 + 0.3 * rng.random()) + rng.normal(size=3) * 0.05
        p.blades(base, base + lean + np.array([0, h, 0]), 0.032 + 0.02 * rng.random(), low, high, 1.0, 5, -0.06)
    for i in range(7):
        a, r = rng.random() * math.tau, 0.26 * math.sqrt(rng.random())
        base = np.array([math.cos(a) * r, -0.1, math.sin(a) * r])
        h = 1.25 + 0.45 * rng.random()
        top = base + np.array([rng.normal() * 0.09, h, rng.normal() * 0.09])
        p.tube([base, (base + top) / 2, top], [0.012, 0.011, 0.008], high * 0.8, 5, [0, 0.5, 1.0])
        k = base + (top - base) * 0.76
        d = unit(top - base)
        p.tube([k, k + d * 0.02, k + d * 0.2, k + d * 0.23], [0.01, 0.034, 0.034, 0.008], head, 7, [0.8, 0.8, 0.98, 1.0], 0.95, 0.2)
    return p


def shrub():
    """Dry desert brush: more twig than leaf."""
    p = Prop()
    wood, straw = srgb('#8a6c4c'), ['#b49a62', '#a48a55', '#c2ab74', '#8f8a58']
    for i in range(15):
        a = i / 15 * math.tau + rng.random()
        out = np.array([math.cos(a), 0, math.sin(a)])
        h, r = 0.45 + 0.4 * rng.random(), 0.25 + 0.4 * rng.random()
        m, e = out * r * 0.45 + np.array([0, h * 0.62, 0]), out * r + np.array([0, h, 0])
        p.tube([(0, 0, 0), m, e], [0.024, 0.016, 0.006], wood, 5, [0, 0.2, 0.45], grain=0.4)
        for _ in range(4):
            q = m + (e - m) * rng.random()
            t = q + unit(rng.normal(size=3) + out + np.array([0, 0.9, 0])) * (0.13 + 0.12 * rng.random())
            p.tube([q, t], [0.008, 0.003], wood * 1.1, 4, [0.3, 0.5])
            p.leaves(t, np.array([0.09, 0.08, 0.09]), 7, 0.034, straw, 0.5)
    return p


def bale():
    """A round straw bale lying on its side, rolled along z."""
    p = Prop()
    r, half = 0.62, 0.46
    straw = srgb('#d3b068')
    t = np.linspace(0, math.tau, 49)[:-1]
    z = np.linspace(-half, half, 9)
    pts = np.stack([np.stack([np.cos(t), np.sin(t), np.zeros(48)], 1) * r * (1 - 0.05 * (abs(q) / half) ** 6) * (1 + 0.035 * (rng.random((48, 1)) - 0.5)) + np.array([0, r * 0.97, q]) for q in z]).reshape(-1, 3)
    tri = [x for i in range(8) for j in range(48) for x in ((i * 48 + j, i * 48 + (j + 1) % 48, i * 48 + 48 + j), (i * 48 + (j + 1) % 48, i * 48 + 48 + (j + 1) % 48, i * 48 + 48 + j))]
    p.add(pts, tri, straw * (0.62 + 0.62 * rng.random((len(pts), 1))))
    for s in (1, -1):
        # The rolled layers show as a spiral on the flat ends.
        a, k = np.meshgrid(t, np.linspace(0.02, 1, 17))
        a, k = a.ravel(), k.ravel()
        q = np.stack([np.cos(a) * k * r * 0.95, np.sin(a) * k * r * 0.95 + r * 0.97, np.full(len(a), s * (half + 0.02)) + 0.012 * np.sin(k * 50 + a) * s], 1)
        tri = [x for i in range(16) for j in range(48) for x in ((i * 48 + j, i * 48 + 48 + j, i * 48 + (j + 1) % 48), (i * 48 + (j + 1) % 48, i * 48 + 48 + j, i * 48 + 48 + (j + 1) % 48))]
        p.add(q, np.array(tri)[:, ::s], straw * (0.78 + 0.3 * np.sin(k * 50 + a)[:, None]) * (0.85 + 0.3 * rng.random((len(q), 1))))
    for _ in range(230):
        a, q = rng.random() * math.tau, (rng.random() - 0.5) * 2 * half
        d = np.array([math.cos(a), math.sin(a), 0])
        b = d * r * 0.98 + np.array([0, r * 0.97, q])
        if b[1] > 0.05:
            p.blades(b, b + unit(d * 0.5 + rng.normal(size=3) * 0.7) * 0.1, 0.014, straw * 0.8, straw * 1.15, 0.15, 1)
    return p


def fence():
    """One 2.4 unit bay along x: two posts and three weathered rails."""
    p = Prop()
    wood = srgb('#8b7763')
    for x in (-1.2, 1.2):
        p.box((x, 0.44, 0), (0.12, 0.98, 0.12), wood * 0.85, rng.normal() * 0.06, rng.normal() * 0.02, worn=0.1)
    for y in (0.28, 0.52, 0.76):
        p.box((0, y + rng.normal() * 0.01, 0.075), (2.62, 0.1, 0.045), wood, 0, rng.normal() * 0.012, 0.35, worn=0.08)
    return p


def barn():
    """A small working barn: boards, tin roof, open hay loft."""
    p = Prop()
    red, trim, tin, dark = srgb('#8e4133'), srgb('#d9cdb8'), srgb('#7d8288'), srgb('#1d1714')
    w, d, h, top = 3.4, 2.6, 1.75, 2.95
    n = 17
    for z in (d / 2, -d / 2):
        for i in range(n):
            x = (i + 0.5) / n * w - w / 2
            y = top - (top - h) * abs(x) / (w / 2) - 0.03
            p.box((x, y / 2, z), (w / n * 0.95, y, 0.06), red * (0.85 + 0.3 * rng.random()), grain=0.2)
    for x in (w / 2, -w / 2):
        for i in range(13):
            p.box((x, h / 2, (i + 0.5) / 13 * d - d / 2), (0.06, h, d / 13 * 0.95), red * (0.85 + 0.3 * rng.random()), grain=0.2)
    slope = math.atan2(top - h, w / 2)
    length = math.hypot(top - h, w / 2) + 0.28
    for s in (1, -1):
        for i in range(12):
            z = (i + 0.5) / 12 * (d + 0.5) - (d + 0.5) / 2
            c = np.array([s * (w / 4 + 0.07), (h + top) / 2 + 0.0, z])
            p.box(c, (length, 0.045 + 0.025 * (i % 2), (d + 0.5) / 12 * 1.01), tin * (0.9 + 0.2 * rng.random()), 0, -s * slope, 0.1, 0.45)
    f = d / 2 + 0.05
    p.box((0, 0.62, f), (1.18, 1.24, 0.04), dark, grain=0)
    for x in (-0.62, 0.62):
        p.box((x, 0.64, f + 0.02), (0.1, 1.3, 0.05), trim, grain=0.08)
    p.box((0, 1.31, f + 0.02), (1.36, 0.1, 0.05), trim, grain=0.08)
    p.box((0, 2.02, f), (0.52, 0.5, 0.04), dark, grain=0)
    for x in (-0.3, 0.3):
        p.box((x, 2.02, f + 0.02), (0.07, 0.6, 0.05), trim, grain=0.08)
    for y in (1.74, 2.3):
        p.box((0, y, f + 0.02), (0.67, 0.07, 0.05), trim, grain=0.08)
    # One leaf of the door stands open.
    p.box((-1.2, 0.62, f + 0.05), (1.1, 1.2, 0.05), red * 0.95, grain=0.1)
    p.box((-1.2, 0.62, f + 0.09), (1.5, 0.08, 0.03), trim, 0, 0.82, 0.08)
    for x in (w / 2, -w / 2):
        p.box((x, h / 2, f - 0.02), (0.12, h, 0.1), trim, grain=0.08)
    return p


def log():
    p = Prop()
    wood = srgb('#6b523c')
    p.tube([(-0.95, 0.17, 0.02), (-0.4, 0.18, 0), (0.3, 0.17, 0.03), (0.95, 0.15, 0)], [0.19, 0.18, 0.165, 0.15], wood, 11, grain=0.6, cap=False)
    for x, r, s in ((0.95, 0.15, 1), (-0.95, 0.19, -1)):
        t = np.arange(12) * math.tau / 12
        for k, c in ((1.0, '#a98a62'), (0.62, '#c4a679'), (0.28, '#97764f')):
            q = np.concatenate([[(x + s * 0.004 * (2 - k), 0.16, 0)], np.stack([np.full(12, x + s * 0.004 * (2 - k)), 0.16 + np.cos(t) * r * k, np.sin(t) * r * k], 1)])
            i = np.arange(12)
            p.add(q, np.stack([np.zeros(12, int), 1 + (i + 1) % 12, 1 + i], 1)[:, ::s], srgb(c))
    p.tube([(0.2, 0.25, 0.05), (0.34, 0.45, 0.16)], [0.05, 0.03], wood, 6, grain=0.4)
    for _ in range(26):
        a, x = rng.normal() * 0.6, (rng.random() - 0.5) * 1.6
        p.stone((x, 0.17 + math.cos(a) * 0.165, math.sin(a) * 0.165), (0.07, 0.025, 0.06), srgb('#64793b'), 10 * rng.random() + 1, 4, 7)
    return p


def fern():
    p = Prop()
    low, high = srgb('#4c6a2c'), srgb('#8ba04a')
    for i in range(9):
        a = i / 9 * math.tau + rng.random() * 0.4
        d = np.array([math.cos(a), 0, math.sin(a)])
        size = 0.5 + 0.2 * rng.random()
        for t in np.linspace(0.12, 1, 12):
            at = d * size * t + np.array([0, math.sin(t * 2.2) * size * 0.55, 0])
            side = np.array([-d[2], 0, d[0]])
            w = size * 0.3 * math.sin(math.pi * (t * 0.85 + 0.12))
            for s in (1, -1):
                p.blades(at, at + side * s * w + d * w * 0.4 - np.array([0, w * 0.25, 0]), 0.045, low, high, t, 1, 0, (0, 1, 0), shape=lambda q: np.array([1.0, 0.15]))
    return p


PROPS = [tree_autumn, tree_amber, tree_green, conifer, rock, rock_flat, pebble, daisy, poppy, cornflower, reeds, shrub, bale, fence, barn, log, fern]


# --- export ----------------------------------------------------------------
def blender(p):
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)


def material():
    m = bpy.data.materials.new('Nature')
    m.use_nodes = True
    nodes, links = m.node_tree.nodes, m.node_tree.links
    shader = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    color = nodes.new('ShaderNodeVertexColor')
    color.layer_name = 'Tint'
    links.new(color.outputs['Color'], shader.inputs['Base Color'])
    shader.inputs['Roughness'].default_value = 0.9
    return m


def build(make, mat):
    parts = make().parts
    cat = lambda i: np.concatenate([q[i] for q in parts])
    p, tri, normal, color, sway, rough, phase = (cat(i) for i in range(7))
    mesh = bpy.data.meshes.new(make.__name__)
    mesh.from_pydata(blender(p).tolist(), [], tri.tolist())
    mesh.shade_smooth()
    col = mesh.color_attributes.new('Tint', 'FLOAT_COLOR', 'POINT')
    col.data.foreach_set('color', np.clip(np.concatenate([color, sway], 1), 0, 1).ravel())
    mesh.color_attributes.active_color = col
    loop = np.empty(len(mesh.loops), int)
    mesh.loops.foreach_get('vertex_index', loop)
    uv = mesh.uv_layers.new(name='Surface')
    uv.data.foreach_set('uv', np.stack([rough[loop, 0], 1 - phase[loop, 0]], 1).ravel())
    mesh.normals_split_custom_set_from_vertices(blender(normal).tolist())
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(make.__name__, mesh)
    bpy.context.collection.objects.link(obj)
    print(f'{make.__name__}: {len(p)} vertices, {len(tri)} triangles')
    return obj


def main():
    out, *rest = sys.argv[sys.argv.index('--') + 1:]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat = material()
    built = [build(make, mat) for make in PROPS]
    bpy.ops.export_scene.gltf(filepath=str(Path(out).resolve()), export_format='GLB', export_yup=True, export_animations=False,
                              export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_materials='EXPORT')
    if not rest:
        return
    scene = bpy.context.scene
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND').inputs[0].default_value = (0.6, 0.7, 0.85, 1)
    scene.world = world
    sun = bpy.data.objects.new('s', bpy.data.lights.new('s', 'SUN'))
    sun.data.energy, sun.rotation_euler = 3.2, (0.8, 0.2, 0.6)
    scene.collection.objects.link(sun)
    for i, obj in enumerate(built):
        size = max(obj.dimensions)
        obj.scale = [2.0 / size] * 3
        obj.location = ((i % 6) * 2.6, -(i // 6) * 3.0, 0)
        if obj.name == 'barn':
            obj.rotation_euler[2] = 0.5
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c'))
    cam.data.type, cam.data.ortho_scale = 'ORTHO', 16.5
    cam.location, cam.rotation_euler = (6.5, -23, 17), (0.92, 0, 0)
    scene.collection.objects.link(cam)
    scene.camera = cam
    scene.render.engine = 'BLENDER_EEVEE'
    scene.view_settings.view_transform = 'Standard'
    scene.render.resolution_x, scene.render.resolution_y = 1500, 900
    scene.render.filepath = str(Path(rest[0]).resolve())
    bpy.ops.render.render(write_still=True)


main()
