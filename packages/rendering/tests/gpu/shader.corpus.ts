import assert from 'node:assert/strict'
import type { Module, Pass, Resource, Slot } from '../../src/ir/types'
import { image as imagePass, module, texture, type Setup } from '../shader-kit'
import type { Job, TestTexture } from './shader.page'

export const size = 16

/** Kernels that both languages must agree on. `x` and `y` come from the texel and from
 * uniforms, so that no compiler can work the result out beforehand. */
export type Kernel = Readonly<{
  name: string
  code: string
  /** Allowed difference, relative to values above 1. 0 for integers. */
  tolerance: number
  reads?: Pass['reads']
  samplers?: Pass['samplers']
  uses?: readonly string[]
  /** What the first texels hold, worked out by hand or in JavaScript. */
  expected?: readonly number[]
  /** Uniforms the host supplies besides those of the pass. */
  host?: Readonly<Record<string, number>>
}>

export const kernel = (body: string) => `fn kernel(id: vec3u) -> Out {\n${body}\n}`
/** Splits 32 bits into two floats that hold them exactly. */
export const bits = `
fn halves(x: u32) -> vec2f { return vec2f(f32(x & 0xffffu), f32(x >> 16u)); }
fn both(a: u32, b: u32) -> Out { return Out(vec4f(halves(a), halves(b))); }
`

export const modules: readonly Module[] = [
  module(
    'test.hash',
    `/* Random numbers from integers, /* nested */ as every effect uses them. */
fn pcg(v: u32) -> u32 {
  let state = v * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
fn next(state: ptr<function, u32>) -> f32 {
  *state = pcg(*state);
  return f32(*state >> 8u) / 16777216.0;
}`,
  ),
  module(
    'test.noise',
    `fn lattice(p: vec3i) -> f32 {
  let q = bitcast<vec3u>(p);
  return f32(pcg(q.x + pcg(q.y + pcg(q.z))) & 0xffffffu) / 16777215.0;
}
fn noise(p: vec3f) -> f32 {
  let cell = vec3i(floor(p));
  let f = fract(p);
  let s = f * f * (3.0 - 2.0 * f);
  var total = 0.0;
  for (var i = 0; i < 8; i++) {
    let corner = vec3i(i & 1, (i >> 1u) & 1, (i >> 2u) & 1);
    let w = mix(1.0 - s, s, vec3f(corner));
    total += w.x * w.y * w.z * lattice(cell + corner);
  }
  return total;
}
fn fbm(p: vec3f, octaves: i32) -> f32 {
  var q = p;
  var amplitude = 0.5;
  var sum = 0.0;
  const turn = mat3x3f(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64);
  for (var i = 0; i < octaves; i++) {
    sum += amplitude * noise(q);
    q = turn * q * 2.02;
    amplitude *= 0.5;
  }
  return sum;
}`,
    { uses: ['test.hash'] },
  ),
  module(
    'test.field',
    'fn field_height(p: vec2f) -> f32 {\n  return sin(p.x * u.waves) * 0.5 + field_offset(p);\n}\nfn field_offset(p: vec2f) -> f32 { return p.y * 0.25; }',
    { fills: 'test.height', uniforms: { waves: { type: 'f32', value: 1.5 } } },
  ),
]
export const slots: readonly Slot[] = [
  {
    kind: 'slot',
    id: 'test.height',
    description: 'Height',
    signature: 'fn field_height(p: vec2<f32>) -> f32',
    fallback: 'return 0.0;',
  },
  {
    kind: 'slot',
    id: 'test.wind',
    description: 'Wind',
    signature: 'fn field_wind(p: vec3f) -> vec3f',
    fallback: 'let speed = 2.0 + pcg_float(p);\nreturn vec3f(speed, 0.0, -speed);',
    uses: ['test.windRandom'],
  },
]
export const extraModules: readonly Module[] = [
  module(
    'test.windRandom',
    'fn pcg_float(p: vec3f) -> f32 { return f32(pcg(u32(p.x)) & 255u) / 255.0; }',
    {
      uses: ['test.hash'],
    },
  ),
]

const structFields = [
  { name: 'position', type: 'vec3f' },
  { name: 'radius', type: 'f32' },
  { name: 'cell', type: 'vec3i' },
  { name: 'flags', type: 'u32' },
  { name: 'transform', type: 'mat4x4f' },
  { name: 'turn', type: 'mat3x3f' },
  { name: 'lobes', type: 'array<vec4f,3>' },
  { name: 'frames', type: 'array<mat4x4f,2>' },
  { name: 'uv', type: 'vec2f' },
] as const
const recordFields = [
  { name: 'count', type: 'u32' },
  { name: 'instances', type: 'u32' },
  { name: 'first', type: 'i32' },
  { name: 'weight', type: 'f32' },
  { name: 'last', type: 'u32' },
] as const
export const resources: readonly Resource[] = [
  texture('out.color', 'rgba32float'),
  texture('out.depth', 'depth32float'),
  {
    kind: 'buffer',
    id: 'in.points',
    struct: 'Point',
    fields: [
      { name: 'position', type: 'vec2f' },
      { name: 'key', type: 'vec2u' },
      { name: 'weight', type: 'f32' },
    ],
    count: 3,
    lifetime: { kind: 'transient' },
  },
  texture('in.color', 'rgba8unorm', { mips: 3 }),
  texture('in.float', 'rgba32float'),
  texture('in.id', 'rgba32uint'),
  texture('in.layers', 'rgba8unorm', { shape: '2d-array' }),
  texture('in.volume', 'rgba8unorm', { shape: '3d' }),
  texture('in.sky', 'rgba8unorm', { shape: 'cube' }),
  texture('in.depth', 'depth16unorm'),
  texture('in.cascades', 'depth16unorm', { shape: '2d-array' }),
  texture('in.cubeDepth', 'depth16unorm', { shape: 'cube' }),
  {
    kind: 'buffer',
    id: 'in.items',
    struct: 'Item',
    fields: structFields,
    count: 40,
    lifetime: { kind: 'transient' },
  },
  {
    kind: 'buffer',
    id: 'in.records',
    struct: 'Record',
    fields: recordFields,
    count: 3000,
    lifetime: { kind: 'transient' },
  },
]

/** The same numbers on every run. */
function sequence(seed: number) {
  let state = seed
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state
  }
}
function pixels(format: TestTexture['format'], count: number, seed: number): number[] {
  const next = sequence(seed)
  const channels = format === 'depth16unorm' ? 1 : 4
  return Array.from({ length: count * channels }, () => {
    const value = next()
    if (format === 'rgba8unorm') return value >>> 24
    if (format === 'depth16unorm') return value >>> 16
    return format === 'rgba32uint' ? value : (value >>> 8) / 65536 - 128
  })
}
function image(
  format: TestTexture['format'],
  shape: TestTexture['shape'],
  [width, height, depth]: readonly [number, number, number],
  mips = 1,
): TestTexture {
  const levels = Array.from({ length: mips }, (_, mip) => {
    const layers = shape === '3d' ? Math.max(1, depth >> mip) : depth
    return pixels(format, (width >> mip) * (height >> mip) * layers, 77 + mip)
  })
  return { format, shape, width, height, depth, mips: levels }
}
export const textures: Job['textures'] = {
  color: image('rgba8unorm', '2d', [8, 4, 1], 3),
  color_next: image('rgba8unorm', '2d', [8, 4, 1], 3),
  missing: image('rgba8unorm', '2d', [1, 1, 1]),
  other: image('rgba32float', '2d', [5, 7, 1]),
  ids: image('rgba32uint', '2d', [6, 6, 1]),
  layers: image('rgba8unorm', '2d-array', [4, 4, 3]),
  volume: image('rgba8unorm', '3d', [4, 4, 4]),
  sky: image('rgba8unorm', 'cube', [4, 4, 6]),
  shadow: image('depth16unorm', '2d', [8, 8, 1]),
  shadow_value: image('depth16unorm', '2d', [8, 8, 1]),
  cascades: image('depth16unorm', '2d-array', [8, 8, 2]),
  cube_shadow: image('depth16unorm', 'cube', [4, 4, 6]),
}
function words(count: number, integers: (word: number) => 'f32' | 'i32' | 'u32') {
  const next = sequence(5)
  const view = new DataView(new ArrayBuffer(4))
  return Array.from({ length: count }, (_, i) => {
    const value = next()
    const kind = integers(i)
    if (kind === 'u32') return value
    if (kind === 'i32') return ((value % 2000) - 1000) >>> 0
    view.setFloat32(0, (value >>> 8) / 1048576 - 8)
    return view.getUint32(0)
  })
}
// An Item takes 88 words: see the layout test.
export const buffers: Job['buffers'] = {
  items: words(88 * 40, (word) =>
    word % 88 === 7 ? 'u32' : word % 88 >= 4 && word % 88 < 7 ? 'i32' : 'f32',
  ),
  records: words(5 * 3000, (word) => (['u32', 'u32', 'i32', 'f32', 'u32'] as const)[word % 5]),
}

export const uniforms: NonNullable<Pass['uniforms']> = {
  scale: { type: 'f32', value: 1.25 },
  seed: { type: 'u32', value: 4242 },
  bias: { type: 'i32', value: -3 },
  zero: { type: 'i32', value: 0 },
  axis: { type: 'vec3f', value: [0.36, 0.48, 0.8] },
  shape: { type: 'mat4x4f', value: [1, 2, 3, 4, 5, 6, 7, 8, -1, -2, 0.5, 3, 0, 1, 0, 1] },
  frame: { type: 'mat3x3f', value: [1, 2, 3, 4, 5, 6, 7, 8, 10] },
  taps: { type: 'array<vec4f,4>', value: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] },
  poses: { type: 'array<mat4x4f,2>', value: Array.from({ length: 32 }, (_, i) => i * 0.25 - 3) },
}

export const read = (resource: string, as: string, more = {}) => ({ resource, as, ...more })
const colorRead = read('in.color', 'color')
export const smooth = { filter: 'linear', mip: 'linear' } as const

export const kernels: readonly Kernel[] = [
  {
    name: 'integer hashing',
    uses: ['test.hash'],
    tolerance: 0,
    code:
      bits +
      kernel(`  var h = pcg(id.x + id.y * 16u);
  h ^= h << 13u; h ^= h >> 17u; h ^= h << 5u;
  return both(h, pcg(h) * 0x85ebca6bu);`),
  },
  {
    name: 'integer division and remainder',
    tolerance: 0,
    code: kernel(`  let a = i32(id.x) * 7 - 50;
  let b = i32(id.y) - 8;
  let v = vec2i(a, -a) / vec2i(b, 3);
  let m = vec2i(a, b) % vec2i(b, -5);
  let big = 4000000000u - id.x;
  return Out(vec4f(f32(v.x + v.y * 1000), f32(m.x + m.y * 100), f32((big / (id.y + 1u)) >> 12u), f32(big % (id.y + 0u))));`),
  },
  {
    name: 'shifts',
    tolerance: 0,
    code:
      bits +
      kernel(`  let x = (id.x * 0x01234567u) ^ 0x89abcdefu;
  let n = id.y;
  let signed = bitcast<i32>(x) >> n;
  let v = vec2u(x, ~x) << vec2u(n, n + 20u);
  return both(bitcast<u32>(signed) ^ v.y, (x >> n) | (1u << (31u - n)) ^ v.x & 0xf0f0u);`).replace(
        '(x >> n) | (1u << (31u - n)) ^ v.x & 0xf0f0u',
        '((x >> n) | (1u << (31u - n))) ^ (v.x & 0xf0f0u)',
      ),
  },
  {
    name: 'counting and moving bits',
    tolerance: 0,
    code:
      bits +
      kernel(`  let x = select((id.x * 0x9e3779b9u) >> (id.y * 2u), 0u, id.x == 3u);
  let s = bitcast<i32>(x);
  let a = countOneBits(x) + 64u * countLeadingZeros(x) + 4096u * countTrailingZeros(x);
  let b = firstLeadingBit(vec3u(x, x >> 3u, 1u)) + firstTrailingBit(vec3u(x, x << 5u, 0u));
  let c = firstLeadingBit(vec2i(s, -s)) * 100 + firstTrailingBit(vec2i(s, ~s)) + countOneBits(vec2i(s, 5));
  let d = extractBits(s, id.y, 9u) + i32(extractBits(x, 4u, id.y * 3u));
  let e = insertBits(vec2u(x, 7u), vec2u(id.x, 0xffffffffu), id.y, 11u) + reverseBits(vec2u(x, id.x));
  return both(a ^ (b.x + b.y * 7u + b.z * 31u) ^ bitcast<u32>(c.x + c.y * 13), bitcast<u32>(d) ^ e.x ^ (e.y * 3u));`),
  },
  {
    name: 'packing',
    tolerance: 0,
    code:
      bits +
      kernel(`  // No product may be a half, which drivers round either way.
  let f = vec4f(vec2f(id.xy) / 15.1, 0.41, -1.25) * u.scale;
  let i = vec4i(vec2i(id.xy) * 30 - 200, -5, 300);
  let a = pack4x8unorm(f) ^ pack4x8snorm(-f) ^ (pack2x16unorm(f.xy) * 3u) ^ (pack2x16snorm(-f.yx) * 5u);
  let b = pack4xI8(i) ^ pack4xU8(vec4u(i)) ^ pack4xI8Clamp(i) ^ (pack4xU8Clamp(vec4u(id, 500u)) << 1u);
  let c = dot4U8Packed(a, b) + bitcast<u32>(dot4I8Packed(a, b));
  return both(a ^ b, c + pack2x16float(vec2f(0.5, 2.0) * f32(id.x)));`),
  },
  {
    name: 'unpacking',
    tolerance: 2e-5,
    code: kernel(`  let x = (id.x * 0x9e3779b9u) ^ (id.y * 0x85ebca6bu);
  let a = unpack4x8unorm(x) + unpack4x8snorm(x);
  let b = vec4f(unpack2x16unorm(x), unpack2x16snorm(x));
  let c = vec4f(unpack4xU8(x)) - vec4f(unpack4xI8(x));
  return Out(a + b * 2.0 + c + vec4f(unpack2x16float(x & 0x3fff3fffu), 0, 0));`),
  },
  {
    name: 'conversions between numbers',
    tolerance: 0,
    code: kernel(`  let f = (f32(id.x) - 8.0) * 600000000.0 * u.scale;
  let small = (f32(id.y) - 8.0) * 0.75;
  let v = vec2u(vec2f(small, -small)) + vec2u(vec2i(i32(small), 1));
  let back = f32(u32(f) >> 8u) + f32(i32(f) / 256);
  let flags = u32(small > 1.0) * 4u + u32(bool(id.x & 1u)) * 2u + u32(bool(small));
  return Out(vec4f(back, f32(v.x >> 16u) + f32(v.y), f32(i32(small)) + f32(flags) * 10.0, f32(vec3f(vec3i(-7) * i32(id.y)).z)));`),
  },
  {
    name: 'bitcasts',
    tolerance: 0,
    code:
      bits +
      kernel(`  let f = vec2f(id.xy) * 1.1 - 4.0;
  let one = bitcast<f32>(0x3f800000u + (id.x << 10u));
  let up = bitcast<f32>(bitcast<u32>(one) + 1u) - one;
  let i = bitcast<vec2i>(vec2f(vec2i(f * 64.0)));
  return both(bitcast<u32>(i.x) ^ bitcast<u32>(up), bitcast<u32>(i.y));`),
  },
  {
    name: 'trigonometry and exponents',
    tolerance: 4e-3,
    code: kernel(`  let x = (f32(id.x) + 0.5) / 16.0;
  let y = (f32(id.y) - 7.5) / 8.0;
  let a = sin(y * 3.0) + cos(x * 5.0) + tan(x) + asin(y) + acos(x) + atan(y * 4.0) + atan2(y, x - 0.5);
  let b = exp(y) + exp2(x) + log(x) + log2(x) + pow(x, 2.2) + sqrt(x) + inverseSqrt(x);
  let c = sinh(y) + cosh(x) + tanh(y) + asinh(y) + acosh(1.0 + x) + atanh(y * 0.9);
  let d = degrees(y) * 0.01 + radians(x * 90.0);
  return Out(vec4f(a, b, c, d));`),
  },
  {
    name: 'rounding and ranges',
    tolerance: 1e-5,
    code: kernel(`  let x = (f32(id.x) - 8.0) * 0.5;
  let y = (f32(id.y) - 7.0) * 0.75 * u.scale;
  let v = vec3f(x, y, x * y);
  let a = round(v) + floor(v) * 10.0 + ceil(v) * 100.0 + trunc(v) * 0.125;
  let b = fract(v) + v % 1.5 + sign(v) + abs(v) + x % vec3f(2.0, -3.0, 0.7);
  let c = clamp(v, vec3f(-1), vec3f(2)) + saturate(v) + min(v, v.yzx) + max(v.zxy, vec3f(0.25)) + step(v, vec3f(0));
  let d = smoothstep(-1.0, 2.0, x) + smoothstep(3.0, -1.0, y) + mix(x, y, 0.25) + mix(v, v.zyx, vec3f(0.1, 0.5, 0.9)).x + fma(x, y, 0.5);
  return Out(vec4f(a.x + a.y * 2.0 + a.z * 3.0, b.x + b.y + b.z, c.x + c.y * 2.0 + c.z, d));`),
  },
  {
    name: 'geometry functions',
    tolerance: 1e-5,
    code: kernel(`  let a = vec3f(vec2f(id.xy) - 7.5, 1.5);
  let n = normalize(u.axis);
  let i = normalize(a);
  let r = reflect(i, n) + refract(i, n, 0.8) + faceForward(n, i, n) + cross(a, n);
  return Out(vec4f(r, length(a) + distance(a, n) + dot(a, n) + f32(dot(vec3i(a), vec3i(1, 2, 3))) + f32(dot(id.xy, vec2u(3u, 5u))) + length(-2.5) + distance(1.0, a.x)));`),
  },
  {
    name: 'fractions and exponents of floats',
    tolerance: 1e-6,
    code: kernel(`  let x = (f32(id.x) - 7.25) * exp2(f32(id.y) - 6.0);
  let m = modf(vec2f(x, -x * 0.3));
  let f = frexp(x);
  let g = frexp(vec3f(x, 0.0, 8.0));
  let l = ldexp(f.fract, f.exp) + ldexp(vec2f(1.5), vec2i(i32(id.x) - 8, 3)).x;
  return Out(vec4f(m.fract.x + m.whole.y, f.fract + f32(f.exp) + g.fract.z + f32(g.exp.y + g.exp.z), l, quantizeToF16(x)));`),
  },
  {
    name: 'matrices',
    tolerance: 2e-5,
    code: `
fn columns(m: mat4x3f, i: u32) -> vec3f { return m[i]; }
${kernel(`  let v = vec4f(vec2f(id.xy) * 0.25, 1.0, 0.5);
  let m = u.shape;
  var n = mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz) * u.frame;
  n[1] = n[1] * 0.5;
  n[id.x % 3u][2] += 1.0;
  let wide = mat4x3f(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12) * u.scale;
  let tall = transpose(wide);
  let square = wide * tall;
  let p = m * v + v * m + (m * transpose(m)) * v * 0.01;
  let q = (n * v.xyz).x + determinant(u.frame) + determinant(mat2x2f(v.xy, v.zw)) + (tall * v.xyz).w;
  let r = columns(wide, id.y % 4u) + square[2] * 0.001 + (m + 2.0 * m - m)[id.x % 4u].yzw;
  return Out(vec4f(p.xy + p.zw, q, r.x + r.y - r.z) + u.poses[id.x & 1u] * v + u.taps[id.y % 4u]);`)}`,
  },
  {
    name: 'structs, arrays and zero values',
    tolerance: 1e-5,
    code: `
struct Inner { weight: f32, spots: array<vec2f, 3>, on: bool }
struct Outer { inner: Inner, many: array<Inner, 2>, key: vec3u, }
alias Weights = array<f32, count>;
const count = 2 + 3;
const kernel_weights = array(0.0625, 0.25, 0.375, 0.25, 0.0625);
const corners = array<vec2f, 4>(vec2f(-1), vec2f(1, -1), vec2f(-1, 1), vec2(1));
const lamp = Inner(3, array<vec2f, 3>(vec2f(1), vec2f(2, 0.5), vec2f()), true);
fn build(x: f32) -> Outer {
  var made = Outer();
  made.inner = lamp;
  made.many[1].spots[2] = vec2f(x, -x);
  made.many[0] = Inner(x, made.many[1].spots, x > 2.0);
  made.key.y = 7;
  return made;
}
fn total(weights: Weights) -> f32 {
  var sum = 0.0;
  for (var i = 0u; i < count; i++) { sum += weights[i] * f32(i); }
  return sum;
}
${kernel(`  let a = build(f32(id.x));
  var copy = a;
  copy.many[id.x & 1u].weight *= 3.0;
  var weights = Weights();
  weights[id.y % count] = 2.0;
  let edge = corners[id.y & 3u] * kernel_weights[id.x % 5u];
  return Out(vec4f(copy.many[0].weight + a.many[1].weight, a.many[0].spots[id.y % 3u].x + f32(a.key.y),
    total(weights) + total(kernel_weights) + a.inner.weight, edge.x + edge.y * 10.0 + select(0.0, 100.0, a.many[0].on && a.inner.on)));`)}`,
  },
  {
    name: 'loops',
    tolerance: 0,
    code: kernel(`  var a = 0u;
  for (var i = 0u; i < 20u; i++) {
    if (i == id.x) { continue; }
    if (i > id.y + 4u) { break; }
    a += i * i;
  }
  var b = id.x;
  var steps = 0;
  while (b != 1u && steps < 60) {
    b = select(b / 2u, b * 3u + 1u, (b & 1u) == 1u);
    steps++;
  }
  var c = 1;
  var k = 0;
  loop {
    if (k >= 9) { break; }
    let odd = k % 2;
    if (odd == 1) { c += 100; continue; }
    c *= 2;
    continuing { let k2 = k + 1; k = k2; }
  }
  var d = 0;
  loop {
    d += 1;
    switch (d % 4) {
      case 1 { continue; }
      case 2, 3: { d += 1; }
      default { d += 2; }
    }
    { let d = 5; if (d > 6) { break; } }
    continuing { d += i32(id.y); break if d > 40; }
  }
  return Out(vec4f(f32(a), f32(steps), f32(c), f32(d)));`),
  },
  {
    name: 'switches',
    tolerance: 0,
    code: `
const three = 3u;
fn pick(x: u32) -> f32 {
  switch x {
    case 0u: { return 10.0; }
    case default, 5: { break; }
    case 1, 2, { return 20.0; }
    case three: { if (x == 3u) { break; } return 1.0; }
    case 0x4: { return 40.0; }
  }
  return 50.0;
}
${kernel(`  var signed = 0;
  switch (i32(id.y) - 3) { case -3: { signed = 1; } case 2: { signed = 2; } default: { signed = -1; } }
  return Out(vec4f(pick(id.x), pick(id.y), f32(signed), 1.0));`)}`,
  },
  {
    name: 'pointers and module variables',
    uses: ['test.hash'],
    tolerance: 1e-6,
    code: `
struct Ray { origin: vec3f, reach: f32, steps: array<i32, 4> }
var<private> total: f32 = 0.5;
var<private> calls: vec2i;
fn advance(ray: ptr<function, Ray>, by: f32) -> bool {
  (*ray).origin += vec3f(by, 0, 0);
  ray.reach -= by;
  ray.steps[calls.x & 3] += 1;
  calls.x++;
  total += by;
  return ray.reach > 0.0;
}
fn swap(a: ptr<function, f32>, b: ptr<function, f32>) { let old = *a; *a = *b; *b = old; }
fn forward(ray: ptr<function, Ray>) { _ = advance(ray, 0.25); }
fn bump(at: ptr<private, vec2i>) { (*at).y += 5; }
${kernel(`  var ray = Ray(vec3f(f32(id.x)), f32(id.y), array(1, 2, 3, 4));
  for (var i = 0; i < 6; i++) { if (!advance(&ray, 1.5)) { break; } }
  forward(&ray);
  bump(&calls);
  var list = array<f32, 3>(1, 2, f32(id.x));
  var at = id.x % 3u;
  let slot = &list[at];
  at = 0u;
  *slot *= 4.0;
  *slot += 1;
  var p = 1.0; var q = 2.0;
  swap(&p, &q);
  let row = &ray.steps;
  var state = id.x + id.y * 31u;
  let a = select(next(&state), next(&state), id.x > 7u);
  let b = next(&state);
  return Out(vec4f(ray.origin.x + ray.reach * 10.0 + total, list[0] + list[1] * 10.0 + list[2] * 100.0 + p,
    f32((*row)[0] + (*row)[1] * 10 + (*row)[2] * 100 + calls.y * 1000), a + b * 2.0));`)}`,
  },
  {
    name: 'vectors, comparisons and choices',
    tolerance: 0,
    code: kernel(`  let a = vec4i(vec2i(id.xy), 3, -2);
  let b = a.wzyx * 2 - 5;
  let less = a < b;
  let same = (a == b) | (a.xyxy != b.zwzw) & less;
  var v = select(a, b, less);
  v.y += select(1, 2, all(less.xy) || any(same.zw));
  v = select(v, -v, !(id.x > 4u & id.y > 2u));
  let w = vec4f(vec3f(v.rgb), 0).bgra;
  let t = vec3<bool>(a.xyz) == vec3<bool>(true, false, true);
  let flat = vec3u(t) + vec3(1u, vec2u(2));
  return Out(w + vec4f(vec3f(flat), f32(v.w)) * 0.5);`)
      .replace('(a == b) | (a.xyxy != b.zwzw) & less', '(a == b) | ((a.xyxy != b.zwzw) & less)')
      .replace('id.x > 4u & id.y > 2u', '(id.x > 4u) & (id.y > 2u)'),
  },
  {
    name: 'constants without a type',
    tolerance: 1e-6,
    expected: [0, 3.5, 7, 4294967296 * 0.25],
    code: `
const half = 1 / 2;
const ratio = 7 / 2.0;
const tau = 2 * 3.14159265358979;
const large = 0xffffffff;
const steps = 5;
const table = array(1, 2, 3);
const vector = vec3(1, 2.5, 3);
const less = min(steps, 4) < 5;
const_assert less && steps == 5;
${kernel(`  const size = steps + 2;
  let x = f32(id.x);
  let mask: u32 = large;
  let shifted = 1 << (id.x & 7u);
  var grid: array<f32, size> = array<f32, size>();
  grid[steps] = tau;
  return Out(vec4f(half * x + f32(shifted - 1) * 0.0, ratio + x * vector.x + f32(table[1] - 2), size + x * grid[5], f32(mask) * 0.25));`)}`,
  },
  {
    name: 'names that GLSL keeps for itself',
    tolerance: 1e-6,
    code: `
struct sampler_info { sample: f32, half: vec2f, output: f32 }
fn mod289(x: vec2f) -> vec2f { return x - floor(x / 289.0) * 289.0; }
fn inverse(m: mat2x2f) -> mat2x2f { return mat2x2f(m[1].y, -m[0].y, -m[1].x, m[0].x) * (1.0 / determinant(m)); }
fn texture(input: f32) -> f32 { let output = input * 2.0; return output; }
fn lessThan(a: f32) -> f32 { let texture = a; { let texture = texture + 1.0; return texture; } }
${kernel(`  let sample = sampler_info(f32(id.x), vec2f(1, 2), 3.0);
  let half = sample.half * sample.output;
  let input = inverse(mat2x2f(2, 1, half.x, 4 + half.y));
  let gl_x = texture(sample.sample) + lessThan(half.x);
  let a__b = mod289(vec2f(id.xy) * 100.0);
  let g_v_0 = 1.0; let result = g_v_0; let int = 2; let double = f32(int);
  return Out(vec4f(input[0] + input[1], gl_x + a__b.x * result, a__b.y * double));`)}`,
  },
  {
    name: 'uniforms, the view and what the linker adds',
    tolerance: 1e-6,
    code: `
fn brightness(v: View) -> f32 { return v.exposure + f32(v.frame) + v.viewProjection[1].z; }
fn sums(all: Uniforms) -> f32 { return all.axis.y + all.taps[1].z; }
${kernel(`  let origin = view.origin + vec3f(view.cell) * view.near;
  let size = u.target_size.xy;
  let whole = view;
  return Out(vec4f(origin.x + origin.y + origin.z, brightness(view) + whole.time, sums(u) + f32(size.x + size.y), view.renderSize.x * view.jitter.y + f32(id.y)));`)}`,
  },
  {
    name: 'slots and shared modules',
    uses: ['test.height', 'test.wind', 'test.noise'],
    tolerance: 1e-4,
    code: kernel(`  let p = vec3f(vec2f(id.xy) * 0.37, u.scale);
  return Out(vec4f(field_height(p.xy), field_wind(p).z, fbm(p, 4), noise(p * 3.0 - 9.5)));`),
  },
  {
    name: 'tracing a ray',
    tolerance: 2e-4,
    code: `
fn scene(p: vec3f) -> f32 {
  let ball = length(p - vec3f(0, 0.2, -3)) - 1.0;
  let box = abs(p - vec3f(0.8, -0.5, -2.5)) - vec3f(0.4);
  return min(ball, length(max(box, vec3f(0))) + min(max(box.x, max(box.y, box.z)), 0.0));
}
fn normal(p: vec3f) -> vec3f {
  const e = vec2f(0.01, 0);
  return normalize(vec3f(scene(p + e.xyy) - scene(p - e.xyy), scene(p + e.yxy) - scene(p - e.yxy), scene(p + e.yyx) - scene(p - e.yyx)));
}
${kernel(`  let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy) * 2.0 - 1.0;
  let direction = normalize(vec3f(uv.x, -uv.y, -1.5));
  var t = 0.0;
  for (var i = 0; i < 48; i++) {
    let d = scene(direction * t);
    t += d;
    if (d < 0.0005 || t > 20.0) { break; }
  }
  let hit = t < 20.0;
  return Out(select(vec4f(0), vec4f(normal(direction * t) * saturate(dot(u.axis, u.axis)), t), hit));`)}`,
  },
  {
    name: 'texture sampling',
    reads: [colorRead, read('in.float', 'other')],
    samplers: {
      smooth_: smooth,
      sharp: {},
      tiled: { ...smooth, address: 'repeat' },
      mirrored: { ...smooth, address: 'mirror' },
    },
    tolerance: 6e-3,
    code: `
fn blur(source: texture_2d<f32>, filtering: sampler, uv: vec2f) -> vec4f {
  var sum = vec4f(0);
  let texel = 1.0 / vec2f(textureDimensions(source));
  for (var i = -1; i <= 1; i++) { sum += textureSampleLevel(source, filtering, uv + vec2f(f32(i), 0) * texel, 0); }
  return sum / 3.0;
}
fn fetch(source: texture_2d<f32>, p: vec2u) -> vec4f { return textureLoad(source, p % textureDimensions(source), 0); }
${kernel(`  let uv = (vec2f(id.xy) + 0.37) / 11.0 - 0.2;
  var c = blur(color, smooth_, uv) + blur(color, tiled, uv);
  c += textureSampleLevel(color, smooth_, uv, 1.3) + textureSampleLevel(color, sharp, uv, 2);
  c += textureSampleLevel(color, mirrored, uv * 2.0, 0.5) + textureSampleGrad(color, smooth_, uv, vec2f(0.2, 0), vec2f(0, 0.1));
  c += textureSampleLevel(color, smooth_, uv, 0, vec2i(1, -1)) + textureSampleBaseClampToEdge(color, smooth_, uv);
  c += fetch(color, id.xy) + textureLoad(color, vec2i(id.xy) % vec2i(4, 2), 1);
  c += fetch(other, id.yx) * 0.01;
  return Out(c);`)}`,
  },
  {
    name: 'texture gathering',
    reads: [colorRead, read('in.id', 'ids')],
    samplers: {
      smooth_: smooth,
      tiled: { ...smooth, address: 'repeat' },
      mirrored: { ...smooth, address: 'mirror' },
      sharp: {},
    },
    tolerance: 1e-5,
    code: kernel(`  let uv = (vec2f(id.xy) + 0.31) / 9.0 - 0.4;
  let a = textureGather(0, color, smooth_, uv) + textureGather(2, color, tiled, uv) * 2.0;
  let b = textureGather(1, color, mirrored, uv) + textureGather(3, color, smooth_, uv, vec2i(2, -1));
  let n = textureGather(1, ids, sharp, uv);
  return Out(a + b * 4.0 + vec4f(n % 7u) * 10.0);`),
  },
  {
    name: 'integer textures',
    reads: [read('in.id', 'ids')],
    tolerance: 0,
    code:
      bits +
      kernel(`  let t = textureLoad(ids, vec2u(id.x % 6u, id.y % 6u), 0);
  let size = textureDimensions(ids, 0);
  return both(t.x ^ t.w, t.y + t.z * size.x);`),
  },
  {
    name: 'layers, volumes and cubes',
    reads: [read('in.layers', 'layers'), read('in.volume', 'volume'), read('in.sky', 'sky')],
    samplers: { smooth_: smooth, sharp: {} },
    tolerance: 8e-3,
    code: kernel(`  let uv = (vec2f(id.xy) + 0.5) / 16.0;
  let layer = i32(id.x % 5u) - 1;
  var c = textureSampleLevel(layers, smooth_, uv, layer, 0.0) + textureLoad(layers, id.xy % 4u, id.x % 3u, 0);
  c += textureSampleLevel(volume, smooth_, vec3f(uv, 0.4), 0.0) + textureLoad(volume, vec3u(id.xy % 4u, 2u), 0);
  c += textureSampleGrad(layers, smooth_, uv, 1u, vec2f(0), vec2f(0)) + textureGather(1, layers, smooth_, uv + 0.01, 2u);
  c += textureSampleLevel(sky, sharp, vec3f(uv * 2.0 - 1.0, 0.3), 0.0) + textureSampleLevel(sky, sharp, vec3f(-1, uv - 0.4), 0.0);
  let sizes = vec4u(textureDimensions(volume), textureNumLayers(layers)) + vec4u(textureDimensions(layers), textureDimensions(sky, 0));
  return Out(c + vec4f(sizes));`),
  },
  {
    name: 'depth textures',
    reads: [
      read('in.depth', 'shadow', { compare: true }),
      read('in.depth', 'shadow_value'),
      read('in.cascades', 'cascades', { compare: true }),
      read('in.cubeDepth', 'cube_shadow', { compare: true }),
    ],
    samplers: {
      nearer: { filter: 'linear', compare: 'greater-equal' },
      farther: { compare: 'less' },
      sharp: {},
    },
    tolerance: 8e-3,
    code: `
fn visibility(map: texture_depth_2d, test: sampler_comparison, uv: vec2f, depth: f32) -> f32 {
  return textureSampleCompareLevel(map, test, uv, depth) + textureSampleCompareLevel(map, test, uv, depth, vec2i(1, 2));
}
${kernel(`  let uv = (vec2f(id.xy) + 0.5) / 16.0 + 0.003;
  let reference = f32(id.x + id.y) / 32.0 + 0.0011;
  let a = visibility(shadow, nearer, uv, reference) + visibility(shadow, farther, uv, reference);
  let b = textureLoad(shadow_value, id.xy / 2u, 0) + textureSampleLevel(shadow_value, sharp, uv, 0) + textureLoad(shadow, id.xy / 2u, 0);
  let c = textureSampleCompareLevel(cascades, nearer, uv, id.x & 1u, reference) + textureSampleCompareLevel(cascades, farther, uv, 1, reference, vec2i(-1, 0));
  let d = textureSampleCompareLevel(cube_shadow, farther, vec3f(uv * 2.0 - 1.0, 0.7), reference);
  let e = textureGatherCompare(shadow, nearer, uv, reference) + textureGather(shadow_value, sharp, uv);
  return Out(vec4f(a, b, c, d + dot(e, vec4f(1, 2, 3, 4))));`)}`,
  },
  {
    name: 'buffers',
    reads: [read('in.items', 'items'), read('in.records', 'records')],
    tolerance: 2e-5,
    code: `
fn weight(item: Item) -> f32 { return item.radius + item.lobes[2].w + item.uv.y; }
fn sum(list: ptr<storage, array<Record>, read>, first: u32, count: u32) -> f32 {
  var total = 0.0;
  for (var i = first; i < first + count; i++) { total += list[i].weight; }
  return total;
}
${kernel(`  let i = (id.x + id.y * 16u) % 40u;
  let item = &items[i];
  let world = (*item).transform * vec4f(item.position, 1.0);
  let turned = items[i].turn * items[i].position + items[i].frames[id.x & 1u][2].xyz + item.turn[id.y % 3u];
  let far = 2999u - id.x * 7u;
  let record = records[far];
  let whole = items[(i + 3u) % 40u];
  let bits = record.count ^ records[far].last ^ (*item).flags ^ whole.flags;
  return Out(vec4f(world.x + turned.y, weight(whole) + item.lobes[id.y % 3u].x + f32(item.cell.z + record.first),
    sum(&records, id.x * 100u, 5u), f32(bits >> 8u)));`)}`,
  },
  {
    name: 'optional, previous and blended reads',
    reads: [
      read('in.color', 'color', { blend: true }),
      read('in.float', 'other', { previous: 1 }),
      read('out.none', 'missing', { optional: true }),
    ],
    host: { mix_color: 0.25, valid_other: 1, scale_other: 0.5 },
    tolerance: 1e-5,
    code: kernel(`  let p = id.xy % vec2u(5u, 4u);
  var c = mix(textureLoad(color, p, 0), textureLoad(color_next, p, 0), mix_color);
  if (valid_other) { c += textureLoad(other, p, 0); }
  if (has_missing) { c += textureLoad(missing, p, 0); }
  return Out(c + mix_color * scale_other);`),
  },
]

/** Raster programs. Both languages must agree on every texel, and `check` says what the
 * picture has to show, so that two equal mistakes are noticed as well. */
export type Drawing = Readonly<{
  name: string
  code: string
  pass?: Partial<Extract<Pass, { type: 'raster' }>>
  raster?: Job['raster']
  tolerance: number
  check(at: (x: number, y: number) => readonly number[]): void
}>
/** Triangles whose edges miss every texel centre. */
const corner = `
const corners = array(vec2f(-0.93, -0.91), vec2f(0.89, -0.87), vec2f(-0.95, 0.97));
`
export const drawings: readonly Drawing[] = [
  {
    name: 'a full-screen pass without a vertex shader',
    code: `@fragment fn fragment(input: Screen) -> Out {
  let edge = fwidth(input.uv.x) + dpdy(input.uv.y);
  return Out(vec4f(input.uv, edge * 100.0, input.position.y));
}`,
    pass: { draw: { kind: 'fullscreen' } },
    tolerance: 1e-5,
    check(at) {
      const [u, v, , y] = at(1, 2)
      near([u, v, y], [1.5 / size, 2.5 / size, 2.5])
    },
  },
  {
    name: 'implicit mip levels',
    code: `@fragment fn fragment(input: Screen) -> Out {
  let uv = input.uv * vec2f(6.0, 3.0);
  return Out(textureSample(color, smooth_, uv) + textureSampleBias(color, smooth_, uv, -1.0) + textureSample(color, smooth_, uv, vec2i(1, 1)));
}`,
    pass: {
      draw: { kind: 'fullscreen' },
      reads: [colorRead],
      samplers: { smooth_: { ...smooth, address: 'repeat' } },
    },
    tolerance: 8e-3,
    check(at) {
      assert.ok(at(3, 3)[0] !== at(9, 5)[0])
    },
  },
  {
    name: 'gradients, comparisons and derivatives of every kind',
    code: `
fn ripples(p: vec2f) -> f32 { return sin(p.x * 0.7) * cos(p.y * 0.4); }
@fragment fn fragment(input: Screen) -> Out {
  let uv = input.uv * vec2f(5.0, 2.0);
  let dx = dpdx(uv); let dy = dpdy(uv);
  let height = ripples(input.position.xy);
  var shaded = textureSampleGrad(color, smooth_, uv, dx * 0.5, dy) - textureSample(color, smooth_, uv);
  let slope = vec2f(dpdxFine(height), dpdyFine(height)) + fwidthFine(input.uv * 8.0);
  var lit = 0.0;
  for (var layer = 0; layer < 2; layer++) {
    lit += textureSampleCompare(cascades, test, input.uv, layer, 0.4);
    if (layer == 1) { continue; }
    lit += 4.0 * textureSampleCompareLevel(cascades, test, input.uv, layer, 0.6);
  }
  let volume_ = textureSampleGrad(volume, smooth_, vec3f(input.uv, 0.4), vec3f(dx, 0), vec3f(dy, 0));
  let sky_ = textureSampleGrad(sky, smooth_, vec3f(input.uv - 0.5, 1.0), vec3f(dx, 0), vec3f(dy, 0));
  if (input.position.x > 14.0 && input.position.y > 14.0) { discard; }
  return Out(vec4f(shaded.xy + volume_.xy, slope.x + lit, slope.y + sky_.x));
}`,
    pass: {
      draw: { kind: 'fullscreen' },
      reads: [
        colorRead,
        read('in.volume', 'volume'),
        read('in.sky', 'sky'),
        read('in.cascades', 'cascades', { compare: true }),
      ],
      samplers: {
        smooth_: { ...smooth, address: 'repeat' },
        test: { filter: 'linear', compare: 'less' },
      },
    },
    // Filtering has 8 bits of weight, and mip selection differs a little.
    tolerance: 2e-2,
    check(at) {
      near(at(15, 15), [0, 0, 0, 0])
      assert.ok(at(2, 3)[2] !== at(9, 5)[2])
    },
  },
  {
    name: 'perspective, flat values, instances and draw records',
    code: `${corner}
struct Varying {
  @builtin(position) position: vec4f,
  @location(0) tint: vec3f,
  @location(2) @interpolate(flat) id: vec2u,
  @location(1) @interpolate(perspective, centroid) depth: f32,
}
@vertex fn vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Varying {
  let w = 1.0 + f32(i);
  let shift = vec2f(f32(n) * 0.9, f32(draw.index) * 0.5);
  var out: Varying;
  out.position = vec4f((corners[i] * 0.4 + shift - 0.3) * w, 0.5 * w, w);
  out.tint[i] = 1.0;
  out.id = vec2u(n + 1u, draw.index);
  out.depth = f32(i);
  return out;
}
@fragment fn fragment(in: Varying) -> Out {
  return Out(vec4f(in.tint.xy * (1.0 + in.depth), f32(in.id.x) + f32(in.id.y) * 10.0, in.position.w));
}`.replace(/\bout\b/g, 'result'),
    raster: { count: 3, instances: 2, draws: [3, 0, 1] },
    tolerance: 1e-4,
    check(at) {
      const ids = new Set(Array.from({ length: size * size }, (_, i) => at(i % size, i >> 4)[2]))
      for (const id of [1, 2, 11, 12]) assert.ok(ids.has(id), `nothing shows ${id}`)
    },
  },
  {
    name: 'vertex buffers',
    code: `
@vertex fn vertex(@location(0) position: vec2f, @location(3) key: vec2u, @location(1) weight: f32) -> Passed {
  return Passed(weight * f32(key.y), vec4f(position, 0, 1));
}
struct Passed { @location(0) value: f32, @builtin(position) @invariant position: vec4f }
@fragment fn fragment(@location(0) value: f32, @builtin(position) at: vec4f) -> @location(0) vec4f { return vec4f(value, at.xyz); }`,
    pass: {
      vertices: [
        {
          buffer: 'in.points',
          attributes: [
            { location: 0, field: 'position' },
            { location: 1, field: 'weight' },
            { location: 3, field: 'key' },
          ],
        },
      ],
    },
    raster: {
      count: 3,
      vertices: {
        stride: 24,
        bytes: points([
          [-0.93, -0.91, 1, 1, 2, 0],
          [0.89, -0.87, 5, 0, 3, 0],
          [-0.95, 0.97, 0, 2, 4, 0],
        ]),
        attributes: [
          { location: 0, offset: 0, type: 'f32', size: 2 },
          { location: 3, offset: 8, type: 'u32', size: 2 },
          { location: 1, offset: 16, type: 'f32', size: 1 },
        ],
      },
    },
    tolerance: 1e-5,
    check(at) {
      // The lower left corner of the screen is in the last row.
      assert.ok(at(1, size - 2)[0] > 0 && at(size - 2, 1)[0] === 0)
      near(at(1, 14).slice(1, 3), [1.5, 14.5])
    },
  },
  ...(['back', 'front'] as const).map((cull): Drawing => ({
    name: `triangles seen from one side with cull ${cull}`,
    code: `${corner}
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  // The first triangle runs counter-clockwise, the second one clockwise.
  let turned = select(corners[i % 3u], -corners[2u - i % 3u].xy * vec2f(1, 1), i > 2u);
  return vec4f(turned, 0.5, 1.0);
}
@fragment fn fragment(@builtin(front_facing) front: bool, @builtin(position) at: vec4f) -> Out {
  return Out(vec4f(select(1.0, 2.0, front), at.xy, 1));
}`,
    pass: { cull },
    raster: { count: 6, cull },
    tolerance: 0,
    check(at) {
      // The first triangle covers the lower left, the second one the upper right.
      assert.equal(at(2, size - 3)[0], cull === 'back' ? 2 : 0)
      assert.equal(at(size - 3, 2)[0], cull === 'back' ? 0 : 1)
    },
  })),
  ...[false, true].map((clipControl): Drawing => ({
    name: `reversed depth ${clipControl ? 'with' : 'without'} clip control`,
    code: `
struct Varying { @builtin(position) position: vec4f, @location(0) @interpolate(flat) id: f32 }
struct Target { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 }
@vertex fn vertex(@builtin(vertex_index) i: u32) -> Varying {
  let uv = vec2f(f32(i & 2u), f32((i << 1u) & 2u));
  // An infinite projection: depth is near / distance.
  let far = 1.0 + f32(draw.index) * 3.0 + uv.x * 4.0;
  return Varying(vec4f((uv * 2.0 - 1.0) * far, 0.1, far), f32(draw.index) + 1.0);
}
@fragment fn fragment(in: Varying) -> Target {
  if (in.position.x < 3.0) { discard; }
  let depth = select(in.position.z, 0.08, in.id == 3.0);
  return Target(vec4f(in.id, depth, in.position.z, 1), depth);
}`,
    pass: { depth: { resource: 'out.depth' } },
    raster: { count: 3, depth: true, draws: [2, 0, 1], clipControl },
    tolerance: 1e-6,
    check(at) {
      assert.equal(at(0, 0)[3], 0)
      assert.equal(at(4, 8)[0], 1)
      assert.equal(at(size - 1, 8)[0], 3)
    },
  })),
]
function near(given: readonly number[], wanted: readonly number[]) {
  given.forEach((value, i) => assert.ok(Math.abs(value - wanted[i]) < 1e-3, `${given} is not ${wanted}`))
}
function points(rows: readonly (readonly number[])[]): number[] {
  const view = new DataView(new ArrayBuffer(rows.length * 24))
  rows.forEach(([x, y, a, b, weight], i) => {
    view.setFloat32(i * 24, x, true)
    view.setFloat32(i * 24 + 4, y, true)
    view.setUint32(i * 24 + 8, a, true)
    view.setUint32(i * 24 + 12, b, true)
    view.setFloat32(i * 24 + 16, weight, true)
  })
  return [...new Uint8Array(view.buffer)]
}

const written = [
  texture('out.color', 'rgba16float'),
  texture('out.mask', 'r32uint'),
  texture('out.layers', 'rgba8unorm', { shape: '2d-array' }),
  texture('out.volume', 'rgba8unorm', { shape: '3d' }),
  texture('out.depth', 'depth32float'),
]
/** Programs whose interface differs from the others. Only the compilers judge them. */
export const shapes: Readonly<Record<string, Setup>> = {
  'several targets of different kinds': {
    resources: written,
    pass: imagePass(
      `fn kernel(id: vec3u) -> Out {
  var out_ = Out();
  out_.color = vec4f(1.0);
  out_.mask.x = id.x;
  out_.layer = vec4f(0.5);
  return out_;
}`,
      {
        writes: [
          { resource: 'out.color', as: 'color' },
          { resource: 'out.mask', as: 'mask' },
          { resource: 'out.layers', as: 'layer', layer: 1 },
        ],
      },
    ),
  },
  'every slice of a volume': {
    resources: written,
    pass: imagePass('fn kernel(id: vec3u) -> Out { return Out(vec4f(vec3f(id) / 8.0, 1.0)); }', {
      writes: [{ resource: 'out.volume', as: 'color' }],
    }),
  },
  'every layer of an array': {
    resources: written,
    pass: imagePass('fn kernel(id: vec3u) -> Out { return Out(vec4f(vec3f(id) / 8.0, 1.0)); }', {
      writes: [{ resource: 'out.layers', as: 'color' }],
    }),
  },
  'a depth-only draw': {
    resources: written,
    pass: {
      kind: 'pass',
      type: 'raster',
      id: 'test.pass',
      depth: { resource: 'out.depth' },
      draw: { kind: 'vertices', count: 3 },
      program: {
        code: '@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return view.viewProjection * vec4f(f32(i), 0, 0, 1); }',
      },
    },
  },
}
