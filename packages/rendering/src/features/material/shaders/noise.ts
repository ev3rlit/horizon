import { module, slot, wgsl } from '../../../ir/build'
import type { Module } from '../../../ir/types'

/** What is known about the generators at a lattice spacing of 1, measured at random places. The
 * test "generators keep the statistics that filtering relies on" measures them again. */
export const statistics = {
  /** Factor that gives a root mean square of 1/3, so nearly all values lie in [-1, 1]. */
  scale: { value: 0.8303, gradient: 1.747, simplex: 92.15 },
  /** Mean square of the gradient after that scaling. */
  slope: { value: 1.202, gradient: 2.282, simplex: 2.294 },
  /** Simplex noise is this much finer than gradient noise with the same spacing. */
  simplexSpacing: 1.7,
  /** Means of the distance to the nearest point and of half its lead over the next one. */
  distance: 0.52,
  edge: 0.0987,
  /** Mean square gradient of half the lead. That of the distance is 1. */
  edgeSlope: 0.565,
}

export const latticeMath = module('field.latticeMath', {
  description:
    'The immutable integer prefix and exact per-corner values shared by direct and resident samples.',
  code: wgsl`
      /** pcg3d, Jarzynski and Olano 2020. */
      fn noise_lattice(cell: vec3i, seed: u32) -> vec3u {
        let p = bitcast<vec3u>(cell) + seed * vec3u(0x9e3779b9u, 0x7f4a7c15u, 0x94d049bbu);
        return p * 1664525u + 1013904223u;
      }
      // The affine prefix distributes over lattice offsets modulo 2^32.
      fn noise_corner(start: vec3u, c: vec3i) -> vec3f {
        var v = start + bitcast<vec3u>(c) * 1664525u;
        v.x += v.y * v.z;
        v.y += v.z * v.x;
        v.z += v.x * v.y;
        v = v ^ (v >> vec3u(16u));
        v.x += v.y * v.z;
        v.y += v.z * v.x;
        v.z += v.x * v.y;
        return vec3f(v >> vec3u(8u)) / 16777216.0;
      }
  `,
})
export const latticeSlot = slot('field.lattice', {
  description: 'Unfiltered lattice corners. Seed and signed lattice coordinates identify a sample.',
  uses: ['field.latticeMath'],
  signature: 'fn field_lattice(start: vec3u, cell: vec3i, offset: vec3i, seed: u32) -> vec3f',
  fallback: 'return noise_corner(start,offset);',
  space: 'world',
})
export const noiseModule: Module = module('field.noise', {
  description: 'Noise with exact gradients that fades out before a pixel grows larger than it.',
  uses: ['field.values', 'field.points', 'field.latticeMath', 'field.lattice'],
  code: wgsl`
      /** Three random numbers in [0, 1) that belong to a lattice point. */
      fn noise_random(cell: vec3i, seed: u32) -> vec3f {
        return noise_corner(noise_lattice(cell, seed),vec3i(0));
      }

      /** The functions below give the gradient in xyz and the value in w. p lies in the lattice
       * cell cell + floor(p). */
      fn noise_value(cell: vec3i, p: vec3f, seed: u32) -> vec4f {
        let base = floor(p);
        let i = cell + vec3i(base);
        let f = p - base;
        let s = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        let d = 30.0 * f * f * (f * (f - 2.0) + 1.0);
        var sum = vec4f(0.0);
        let start = noise_lattice(i,seed);
        for (var k = 0; k < 8; k++) {
          let c = vec3i(k & 1, (k >> 1) & 1, k >> 2);
          let on = vec3f(c);
          let w = mix(1.0 - s, s, on);
          let r = field_lattice(start,i,c,seed).x * 2.0 - 1.0;
          let sign = on * 2.0 - 1.0;
          sum += r * vec4f(
            sign.x * d.x * w.y * w.z, w.x * sign.y * d.y * w.z, w.x * w.y * sign.z * d.z,
            w.x * w.y * w.z);
        }
        return sum * ${statistics.scale.value.toFixed(5)};
      }
      /** Perlin 2002. */
      fn noise_gradient(cell: vec3i, p: vec3f, seed: u32) -> vec4f {
        let base = floor(p);
        let i = cell + vec3i(base);
        let f = p - base;
        let s = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        let d = 30.0 * f * f * (f * (f - 2.0) + 1.0);
        var sum = vec4f(0.0);
        let start = noise_lattice(i,seed);
        for (var k = 0; k < 8; k++) {
          let c = vec3i(k & 1, (k >> 1) & 1, k >> 2);
          let on = vec3f(c);
          let w = mix(1.0 - s, s, on);
          let g = field_lattice(start,i,c,seed) * 2.0 - 1.0;
          let r = dot(g, f - on);
          let sign = on * 2.0 - 1.0;
          let all = w.x * w.y * w.z;
          sum += vec4f(
            g * all + r * vec3f(
              sign.x * d.x * w.y * w.z, w.x * sign.y * d.y * w.z, w.x * w.y * sign.z * d.z),
            r * all);
        }
        return sum * ${statistics.scale.gradient.toFixed(5)};
      }
      fn noise_simplex_corner(start: vec3u, cell: vec3i, seed: u32, offset: vec3i, x: vec3f) -> vec4f {
        let t = max(0.5 - dot(x, x), 0.0);
        let g = field_lattice(start,cell,offset,seed) * 2.0 - 1.0;
        let r = dot(g, x);
        let t2 = t * t;
        return vec4f(g * (t2 * t2) - x * (8.0 * t2 * t * r), t2 * t2 * r);
      }
      /** Perlin 2001. The three coordinates of cell must add up to a multiple of 3. */
      fn noise_simplex(cell: vec3i, p: vec3f, seed: u32) -> vec4f {
        let skew = (cell.x + cell.y + cell.z) / 3;
        let base = floor(p + dot(p, vec3f(1.0 / 3.0)));
        let i = cell + vec3i(skew) + vec3i(base);
        let a = p - base + dot(base, vec3f(1.0 / 6.0));
        // The order of the coordinates says which of six tetrahedra this is.
        let g = step(a.yzx, a.xyz);
        let l = 1.0 - g;
        let one = min(g, l.zxy);
        let two = max(g, l.zxy);
        let start = noise_lattice(i, seed);
        return (noise_simplex_corner(start,i,seed, vec3i(0), a)
          + noise_simplex_corner(start,i,seed, vec3i(one), a - one + 1.0 / 6.0)
          + noise_simplex_corner(start,i,seed, vec3i(two), a - two + 1.0 / 3.0)
          + noise_simplex_corner(start,i,seed, vec3i(1), a - 0.5)) * ${statistics.scale.simplex.toFixed(5)};
      }

      /** How much of a pattern with this spacing a pixel of this width still shows. */
      fn noise_visible(width: f32, spacing: f32) -> f32 {
        return 1.0 - smoothstep(0.3, 0.9, width / spacing);
      }
      /** Lattice steps along a cell of the point. Whole numbers join seamlessly at its border. */
      fn noise_steps(at: Point, spacing: f32, unit: f32) -> vec3f {
        return max(round(at.size / (spacing * unit)), vec3f(1.0)) * unit;
      }
      /** One octave. basis is 0 for value, 1 for gradient and 2 for simplex noise. */
      fn noise_octave(at: Point, basis: u32, spacing: f32, seed: u32) -> vec4f {
        let simplex = basis == 2u;
        let steps = noise_steps(at, spacing * select(1.0, ${statistics.simplexSpacing.toFixed(3)}, simplex),
          select(1.0, 3.0, simplex));
        let k = steps / at.size;
        let cell = at.cell * vec3i(steps);
        var n: vec4f;
        if (basis == 0u) { n = noise_value(cell, at.place * k, seed + at.seed); }
        else if (basis == 1u) { n = noise_gradient(cell, at.place * k, seed + at.seed); }
        else { n = noise_simplex(cell, at.place * k, seed + at.seed); }
        return vec4f(n.xyz * k, n.w);
      }
      /** Mean square slope of an octave along the surface, for a spacing of 1. */
      fn noise_slope(basis: u32) -> f32 {
        // A surface shows two of the three dimensions of the gradient.
        return (2.0 / 3.0) * select(select(${statistics.slope.simplex.toFixed(5)},
          ${statistics.slope.gradient.toFixed(5)}, basis == 1u), ${statistics.slope.value.toFixed(5)}, basis == 0u);
      }
      /** Sum of octaves. form is 0 for plain noise, 1 for sharp ridges and 2 for round billows.
       * Ridges and billows lie in [0, 1], plain noise around 0. */
      fn noise_fractal(
        at: Point, basis: u32, form: u32, spacing: f32, octaves: i32,
        gain: f32, lacunarity: f32, seed: u32,
      ) -> Field {
        var value = 0.0;
        var gradient = vec3f(0.0);
        var lost = 0.0;
        var weight = 1.0;
        var size = spacing;
        var total = 0.0;
        let slope = noise_slope(basis) * point_scale(at);
        for (var i = 0; i < octaves; i++) {
          let shown = noise_visible(at.width, size);
          var part = slope / (size * size);
          if (shown > 0.0) {
            var n = noise_octave(at, basis, size, seed + u32(i) * 101u) * shown;
            if (form != 0u) {
              // The mean of |n| is 0.8 of its deviation. Hidden octaves keep that level.
              let soft = sqrt(n.w * n.w + 1e-4 + 0.07 * (1.0 - shown));
              n = vec4f(n.xyz * (n.w / soft), soft);
            }
            value += weight * n.w;
            gradient += weight * n.xyz;
          } else if (form != 0u) { value += weight * 0.2648; }
          part *= 1.0 - shown * shown;
          lost += weight * weight * part;
          total += select(weight * weight, weight, form != 0u);
          weight *= gain;
          size /= lacunarity;
        }
        let k = select(inverseSqrt(total), select(1.0, -1.0, form == 1u) / total, form != 0u);
        return Field(value * k + select(0.0, 1.0, form == 1u), at.turn * gradient * k, lost * k * k);
      }

      /** The two nearest points of a jittered lattice (Worley 1996). */
      struct Cells {
        /** Way from the point to here and its length, in lattice steps. */
        nearest: vec4f,
        next: vec4f,
        id: vec3i,
        /** 1 while the cells are larger than a pixel, then down to 0. */
        shown: f32,
        spacing: f32,
        turn: mat3x3f,
        scale: f32,
        seed: u32,
      }
      fn cells_find(at: Point, spacing: f32, jitter: f32, seed: u32) -> Cells {
        let shown = noise_visible(at.width, spacing);
        var nearest = vec4f(0.0, 0.0, 0.0, 8.0);
        var next = nearest;
        var id = vec3i(0);
        if (shown > 0.0) {
          let steps = noise_steps(at, spacing, 1.0);
          let p = at.place * steps / at.size;
          let base = floor(p);
          let f = p - base;
          let cell = at.cell * vec3i(steps) + vec3i(base);
          let start = noise_lattice(cell,seed + at.seed);
          for (var n = 0; n < 27; n++) {
            // The middle comes first, so that most of the others are too far to matter.
            let m = (n + 13) % 27;
            let c = vec3i(m % 3, (m / 3) % 3, m / 9) - 1;
            let gap = max(max(vec3f(c) - f, f - vec3f(c) - 1.0), vec3f(0.0));
            if (dot(gap, gap) > next.w * next.w) { continue; }
            let r = field_lattice(start,cell,c,seed+at.seed);
            let away = f - vec3f(c) - 0.5 - (r - 0.5) * jitter;
            let d = max(length(away), 1e-5);
            let found = vec4f(away, d);
            let closer = d < nearest.w;
            next = select(select(next, found, d < next.w), nearest, closer);
            nearest = select(nearest, found, closer);
            id = select(id, cell + c, closer);
          }
        }
        return Cells(nearest, next, id, shown, spacing, at.turn, point_scale(at), seed + at.seed);
      }
      /** Distance to the nearest point, in lattice steps. */
      fn cells_distance(c: Cells) -> Field {
        let hidden = (2.0 / 3.0) * (1.0 - c.shown * c.shown) * c.scale / (c.spacing * c.spacing);
        return Field(mix(${statistics.distance.toFixed(5)}, c.nearest.w, c.shown),
          c.turn * c.nearest.xyz * (c.shown / (c.spacing * c.nearest.w)), hidden);
      }
      /** Half the lead of the nearest point over the next: 0 on the border between two cells. */
      fn cells_edge(c: Cells) -> Field {
        let hidden = (2.0 / 3.0) * ${statistics.edgeSlope.toFixed(5)}
          * (1.0 - c.shown * c.shown) * c.scale / (c.spacing * c.spacing);
        return Field(mix(${statistics.edge.toFixed(5)}, 0.5 * (c.next.w - c.nearest.w), c.shown),
          c.turn * (c.next.xyz / c.next.w - c.nearest.xyz / c.nearest.w) * (0.5 * c.shown / c.spacing),
          hidden);
      }
      /** A plane through each cell, tilted its own way, around 0.5. */
      fn cells_facet(c: Cells, salt: u32) -> Field {
        let tilt = noise_random(c.id, c.seed + 7919u * (salt + 1u)) - 0.5;
        // The mean square length of the tilt is 1/4.
        let hidden = (2.0 / 3.0) * 0.25 * (1.0 - c.shown * c.shown) * c.scale / (c.spacing * c.spacing);
        return Field(0.5 + dot(c.nearest.xyz, tilt) * c.shown,
          c.turn * tilt * (c.shown / c.spacing), hidden);
      }
      /** A random number for each cell, and its mean once the cells are too small to see. */
      fn cells_random(c: Cells, salt: u32) -> Field {
        return field_constant(mix(0.5, noise_random(c.id, c.seed + 7919u * (salt + 1u)).x, c.shown));
      }

      /** Straight waves of a length along a direction. steps counts them per cell of the point. */
      fn noise_waves(at: Point, along: vec3f, shift: Field, pixel: f32) -> Field {
        // Whole waves per cell join seamlessly at its border.
        let steps = round(along * at.size);
        let phase = fract(dot(steps / at.size, at.place) + shift.value);
        let change = at.turn * (steps / at.size) + shift.gradient;
        let shown = 1.0 - smoothstep(0.2, 0.5, length(change) * pixel);
        let angle = 6.2831853 * phase;
        return Field(sin(angle) * shown, change * (6.2831853 * cos(angle) * shown),
          (1.0 - shown * shown) * 0.5 * 39.478418 * dot(change, change));
      }

      struct Stripes {
        /** Signed distance to the nearest line, m, and its world gradient. */
        distance: Field,
        id: i32,
        shown: f32,
        seed: u32,
      }
      /** Parallel lines. along crosses them and is one over their distance long. */
      fn stripes_find(at: Point, along: vec3f, spacing: f32, shift: Field, seed: u32) -> Stripes {
        // Whole lines per cell join seamlessly at its border.
        let steps = round(along * at.size);
        let q = dot(steps / at.size, at.place) + shift.value;
        let line = round(q);
        let change = at.turn * (steps / at.size) + shift.gradient;
        let whole = at.cell * vec3i(steps);
        return Stripes(Field((q - line) * spacing, change * spacing, 0.0),
          whole.x + whole.y + whole.z + i32(line), noise_visible(at.width, spacing), seed + at.seed);
      }
      fn stripes_random(s: Stripes, salt: u32) -> Field {
        return field_constant(
          mix(0.5, noise_random(vec3i(s.id, 0, 0), s.seed + 7919u * (salt + 1u)).x, s.shown));
      }

      struct Tiles {
        /** Distance from the border, in units of the point, and its world gradient. */
        edge: Field,
        id: vec3i,
        shown: f32,
        seed: u32,
      }
      /** Rectangles in the plane of two axes. Row n is shifted by n times shift of a width. */
      fn tiles_find(at: Point, a: i32, b: i32, size: vec2f, shift: f32, seed: u32) -> Tiles {
        let whole = vec2f(at.size[a], at.size[b]);
        let steps = max(round(whole / size), vec2f(1.0));
        let unit = whole / steps;
        let y = at.place[b] / unit.y;
        let row = at.cell[b] * i32(steps.y) + i32(floor(y));
        let x = at.place[a] / unit.x + fract(f32(row & 0xffff) * shift);
        let p = vec2f(fract(x), fract(y));
        let near = min(p, 1.0 - p) * unit;
        let sign = select(vec2f(-1.0), vec2f(1.0), p < vec2f(0.5));
        let vertical = near.x < near.y;
        let shown = noise_visible(at.width, min(unit.x, unit.y));
        let gradient = select(at.turn[b] * sign.y, at.turn[a] * sign.x, vertical) * shown;
        let mean = 0.25 * min(unit.x, unit.y);
        return Tiles(Field(mix(mean, min(near.x, near.y), shown), gradient, 0.0),
          vec3i(at.cell[a] * i32(steps.x) + i32(floor(x)), row, a * 3 + b), shown, seed + at.seed);
      }
      fn tiles_random(t: Tiles, salt: u32) -> Field {
        return field_constant(mix(0.5, noise_random(t.id, t.seed + 7919u * (salt + 1u)).x, t.shown));
      }
    `,
})
