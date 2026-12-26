import { module, read, wgsl } from '../../../ir/build'
import type { Module } from '../../../ir/types'

/** Values over space that know their own gradient and what a pixel cannot show of them. */
export const fieldModule: Module = module('field.values', {
  description: 'Fields and their arithmetic. Every operation carries the gradient along.',
  uses: ['surface.types'],
  code: wgsl`
    struct Field {
      value: f32,
      /** Change per metre in world space. Its part along the surface normal means nothing. */
      gradient: vec3f,
      /** Mean square of the slope along the surface that filtering took away, 1/m^2. */
      lost: f32,
    }
    /** Width of a pixel on the surface for band limits, m. Between both axes of a slanted pixel:
     * the long one alone would blur, the short one alone would flicker. */
    fn field_pixel(input: SurfaceInput) -> f32 {
      let short = view.pixelAngle * length(input.position);
      return sqrt(short * max(input.footprint, short));
    }
    fn field_constant(value: f32) -> Field { return Field(value, vec3f(0.0), 0.0); }
    /** Applies a function whose value and derivative at this point are known. */
    fn field_chain(x: Field, value: f32, derivative: f32) -> Field {
      return Field(value, x.gradient * derivative, x.lost * derivative * derivative);
    }
    fn field_add(a: Field, b: Field) -> Field {
      return Field(a.value + b.value, a.gradient + b.gradient, a.lost + b.lost);
    }
    fn field_subtract(a: Field, b: Field) -> Field {
      return Field(a.value - b.value, a.gradient - b.gradient, a.lost + b.lost);
    }
    fn field_multiply(a: Field, b: Field) -> Field {
      return Field(
        a.value * b.value,
        a.gradient * b.value + b.gradient * a.value,
        a.lost * b.value * b.value + b.lost * a.value * a.value,
      );
    }
    fn field_divide(a: Field, b: Field) -> Field {
      let d = select(-1.0, 1.0, b.value >= 0.0) * max(abs(b.value), 1e-6);
      let value = a.value / d;
      return Field(
        value,
        (a.gradient - b.gradient * value) / d,
        (a.lost + b.lost * value * value) / (d * d),
      );
    }
    fn field_mix(a: Field, b: Field, t: Field) -> Field {
      let s = 1.0 - t.value;
      let d = b.value - a.value;
      return Field(
        a.value + d * t.value,
        a.gradient * s + b.gradient * t.value + t.gradient * d,
        a.lost * s * s + b.lost * t.value * t.value + t.lost * d * d,
      );
    }
    fn field_minimum(a: Field, b: Field) -> Field {
      if (a.value < b.value) { return a; }
      return b;
    }
    fn field_maximum(a: Field, b: Field) -> Field {
      if (a.value > b.value) { return a; }
      return b;
    }
    /** Minimum with a round valley of the given width (Quilez, polynomial). */
    fn field_smooth_minimum(a: Field, b: Field, width: f32) -> Field {
      let t = saturate(0.5 + 0.5 * (b.value - a.value) / width);
      let m = field_mix(b, a, field_constant(t));
      return Field(m.value - width * t * (1.0 - t), m.gradient, m.lost);
    }
    fn field_absolute(x: Field) -> Field {
      return field_chain(x, abs(x.value), select(-1.0, 1.0, x.value >= 0.0));
    }
    fn field_power(x: Field, power: f32) -> Field {
      let base = max(x.value, 1e-6);
      let value = pow(base, power);
      return field_chain(x, value, select(0.0, power * value / base, x.value > 0.0));
    }
    fn field_clamp(x: Field, low: f32, high: f32) -> Field {
      return field_chain(x, clamp(x.value, low, high),
        select(0.0, 1.0, x.value > low && x.value < high));
    }
    fn field_sine(x: Field) -> Field {
      return field_chain(x, sin(6.2831853 * fract(x.value)),
        6.2831853 * cos(6.2831853 * fract(x.value)));
    }
    /** Straight line through (a, 0) and (b, 1), held at its ends. */
    fn field_linear(x: Field, a: f32, b: f32) -> Field {
      let t = (x.value - a) / (b - a);
      return field_chain(x, saturate(t), select(0.0, 1.0 / (b - a), t > 0.0 && t < 1.0));
    }
    /** Smooth step from 0 at a to 1 at b, at least as wide as a pixel. */
    fn field_smooth(x: Field, a: f32, b: f32, pixel: f32) -> Field {
      let half = 0.5 * max(abs(b - a), length(x.gradient) * pixel + 1e-6);
      let slope = select(-0.5, 0.5, b >= a) / half;
      let t = saturate((x.value - 0.5 * (a + b)) * slope + 0.5);
      return field_chain(x, t * t * (3.0 - 2.0 * t), 6.0 * t * (1.0 - t) * slope);
    }
    /** Distance to where the field is 0, to first order (Quilez), in metres. */
    fn field_to_zero(x: Field) -> Field {
      let size = max(length(x.gradient), 1e-6);
      return Field(abs(x.value) / size, x.gradient * (select(-1.0, 1.0, x.value >= 0.0) / size), 0.0);
    }
    /** A line of a width along the contour where the field is 0, with edges of the given softness, m.
     * A line thinner than a pixel covers a share of it instead of getting wider. */
    fn field_line(x: Field, width: f32, softness: f32, pixel: f32) -> Field {
      let d = field_to_zero(x);
      let shown = max(width, pixel);
      let soft = max(softness, pixel);
      let share = saturate(width / shown);
      let t = saturate((0.5 * (shown + soft) - d.value) / soft);
      return Field(share * t * t * (3.0 - 2.0 * t),
        d.gradient * (-share * 6.0 * t * (1.0 - t) / soft), 0.0);
    }
    /** Replaces the function before from x = a on by a cubic in x - a. */
    fn field_piece(before: Field, x: Field, a: f32, c: vec4f) -> Field {
      if (x.value < a) { return before; }
      let t = x.value - a;
      return field_chain(x, c.x + t * (c.y + t * (c.z + t * c.w)),
        c.y + t * (2.0 * c.z + t * 3.0 * c.w));
    }

    /** The slope of a relief: how its height changes along the surface. */
    struct Slope {
      /** World vector that points uphill, m/m. */
      vector: vec3f,
      /** Mean square slope that filtering took away. */
      lost: f32,
    }
    fn slope_of(x: Field, depth: f32) -> Slope {
      return Slope(x.gradient * depth, x.lost * depth * depth);
    }
    fn slope_add(a: Slope, b: Slope) -> Slope {
      return Slope(a.vector + b.vector, a.lost + b.lost);
    }
    fn slope_scale(a: Slope, k: Field) -> Slope {
      return Slope(a.vector * k.value, a.lost * k.value * k.value);
    }
    /** Unit normal of a relief with this slope on a surface with the normal n. */
    fn slope_normal(n: vec3f, s: vec3f) -> vec3f {
      return normalize(n - (s - n * dot(n, s)));
    }
    /** Turns v by the shortest rotation that takes the unit vector a to b. */
    fn slope_turn(v: vec3f, a: vec3f, b: vec3f) -> vec3f {
      let axis = cross(a, b);
      return v + cross(axis, v) + cross(axis, cross(axis, v)) / max(1.0 + dot(a, b), 1e-3);
    }
    /** Lays a detail over a relief: the normals of the detail turn with the relief below.
     * Reoriented normal mapping, Barre-Brisebois and Hill 2012, in world space. */
    fn slope_over(n: vec3f, below: Slope, detail: Slope) -> Slope {
      let turned = slope_turn(slope_normal(n, detail.vector), n, slope_normal(n, below.vector));
      return Slope(n - turned / max(dot(turned, n), 0.1), below.lost + detail.lost);
    }
  `,
})

export const pointModule: Module = module('field.points', {
  description: 'Places at which fields are evaluated, with the world gradient of each coordinate.',
  uses: ['surface.types', 'field.values', 'scene.transforms'],
  code: wgsl`
    /** A place with three coordinates: cell * size + place. The whole cells are integers, so a
     * pattern is the same wherever the camera is, and never runs out of digits. */
    struct Point {
      cell: vec3i,
      place: vec3f,
      size: vec3f,
      /** Column i is the world gradient of coordinate i. */
      turn: mat3x3f,
      /** Width of a pixel in these coordinates. */
      width: f32,
      seed: u32,
    }
    fn point_width(turn: mat3x3f, pixel: f32) -> f32 {
      return pixel * sqrt(max(dot(turn[0], turn[0]), max(dot(turn[1], turn[1]), dot(turn[2], turn[2]))));
    }
    /** Mean square of the three column lengths. */
    fn point_scale(at: Point) -> f32 {
      return (dot(at.turn[0], at.turn[0]) + dot(at.turn[1], at.turn[1])
        + dot(at.turn[2], at.turn[2])) / 3.0;
    }
    fn point_world(input: SurfaceInput, pixel: f32) -> Point {
      return Point(view.cell, view.origin + input.position, vec3f(1024.0),
        mat3x3f(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0), pixel, 0u);
    }
    /** Metres along the axes of the instance, so the pattern moves with it but keeps its scale. */
    fn point_object(input: SurfaceInput, pixel: f32, own: bool) -> Point {
      let i = input.instance;
      let x = vec3f(scene_instances[i].rowX.x, scene_instances[i].rowY.x, scene_instances[i].rowZ.x);
      let y = vec3f(scene_instances[i].rowX.y, scene_instances[i].rowY.y, scene_instances[i].rowZ.y);
      let z = vec3f(scene_instances[i].rowX.z, scene_instances[i].rowY.z, scene_instances[i].rowZ.z);
      let turn = mat3x3f(normalize(x), normalize(y), normalize(z));
      let from_center = input.position - scene_position(i, vec3f(0.0));
      let seed = select(0u, u32(scene_instances[i].random * 65535.0) + 1u, own);
      return Point(vec3i(0), from_center * turn, vec3f(1024.0), turn, pixel, seed);
    }
    /** Texture coordinates. Fragment stage only. */
    fn point_uv(input: SurfaceInput, pixel: f32) -> Point {
      // World gradients of u and v from screen derivatives, Mikkelsen 2020.
      let x = dpdx(input.position);
      let y = dpdy(input.position);
      let a = cross(y, input.normal);
      let b = cross(input.normal, x);
      let d = dot(x, a);
      let k = select(-1.0, 1.0, d >= 0.0) / max(abs(d), 1e-20);
      let turn = mat3x3f(
        (a * input.dx.x + b * input.dy.x) * k, (a * input.dx.y + b * input.dy.y) * k, vec3f(0.0));
      return Point(vec3i(0), vec3f(input.uv, 0.0), vec3f(1024.0), turn, point_width(turn, pixel), 0u);
    }
    fn point_stretch(at: Point, factor: vec3f, pixel: f32) -> Point {
      let turn = mat3x3f(at.turn[0] * factor.x, at.turn[1] * factor.y, at.turn[2] * factor.z);
      return Point(at.cell, at.place * factor, at.size * abs(factor), turn,
        point_width(turn, pixel), at.seed);
    }
    /** Moves the place by three fields. */
    fn point_warp(at: Point, x: Field, y: Field, z: Field, pixel: f32) -> Point {
      let turn = mat3x3f(at.turn[0] + x.gradient, at.turn[1] + y.gradient, at.turn[2] + z.gradient);
      return Point(at.cell, at.place + vec3f(x.value, y.value, z.value), at.size, turn,
        point_width(turn, pixel), at.seed);
    }
    fn point_coordinate(at: Point, axis: i32) -> Field {
      return Field(f32(at.cell[axis]) * at.size[axis] + at.place[axis], at.turn[axis], 0.0);
    }
  `,
})

export const readingModule: Module = module('field.readings', {
  description: 'Fields that come from the mesh and from the scene.',
  uses: ['surface.types', 'field.values', 'scene.transforms'],
  reads: [read('scene.surfaces', { as: 'field_surfaces' })],
  code: wgsl`
    /** Mean curvature of the mesh, 1/m: positive on ridges, negative in hollows. Fragment stage
     * only. It is even within a triangle, because vertex normals are interpolated. */
    fn field_curvature(input: SurfaceInput) -> Field {
      let x = dpdx(input.position);
      let y = dpdy(input.position);
      let bend = dot(dpdx(input.normal), x) / max(dot(x, x), 1e-12)
        + dot(dpdy(input.normal), y) / max(dot(y, y), 1e-12);
      return field_constant(0.5 * bend);
    }
    fn field_facing(n: vec3f, direction: vec3f) -> Field { return field_constant(dot(n, direction)); }
    fn field_extra(input: SurfaceInput, index: u32) -> Field {
      let row = field_surfaces[input.surface];
      if (index < 4u) { return field_constant(row.extra0[index]); }
      return field_constant(row.extra1[index - 4u]);
    }
    fn field_random(input: SurfaceInput, salt: u32) -> Field {
      // Steps of the golden ratio give each salt numbers of its own.
      return field_constant(fract(scene_instances[input.instance].random + f32(salt) * 0.61803399));
    }
    fn field_tint(input: SurfaceInput) -> vec3f { return field_surfaces[input.surface].baseColor.rgb; }
  `,
})
