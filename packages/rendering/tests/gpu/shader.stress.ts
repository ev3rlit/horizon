import { bits, kernel, read, smooth, type Kernel } from './shader.corpus'

const color = read('in.color', 'color')
const everyShape = [
  color,
  read('in.layers', 'layers'),
  read('in.volume', 'volume'),
  read('in.sky', 'sky'),
  read('in.id', 'ids'),
]
const shadows = [
  read('in.depth', 'shadow', { compare: true }),
  read('in.depth', 'shadow_value'),
  read('in.cascades', 'cascades', { compare: true }),
  read('in.cubeDepth', 'cube_shadow', { compare: true }),
]

/** What clouds, fluids, light transport and virtual geometry write: longer programs than the
 * corpus, with the constructs of WGSL nested in each other. */
export const kernels: readonly Kernel[] = [
  {
    // Metal lost components of what `nearest` and `turned` return when they were called repeatedly.
    name: 'results of large functions, several at a time',
    tolerance: 2e-3,
    code: `
struct Found { near: vec4f, next: vec4f, id: vec3i, seed: u32 }
fn random(c: vec3i, seed: u32) -> vec3f {
  var v = (bitcast<vec3u>(c) + seed * vec3u(2654435769u, 2135587861u, 2496678331u)) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3f(v >> vec3u(8u)) / 16777216.0;
}
fn nearest(lattice: vec3i, p: vec3f, spacing: f32, jitter: f32, seed: u32) -> Found {
  var near = vec4f(0.0, 0.0, 0.0, 8.0);
  var next = near;
  var id = vec3i(0);
  let steps = max(round(vec3f(1024.0) / spacing), vec3f(1.0));
  let place = p * steps / 1024.0;
  let base = floor(place);
  let f = place - base;
  let cell = lattice * vec3i(steps) + vec3i(base);
  for (var n = 0; n < 27; n++) {
    let m = (n + 13) % 27;
    let c = vec3i(m % 3, (m / 3) % 3, m / 9) - 1;
    let gap = max(max(vec3f(c) - f, f - vec3f(c) - 1.0), vec3f(0.0));
    if (dot(gap, gap) > next.w * next.w) { continue; }
    let away = f - vec3f(c) - 0.5 - (random(cell + c, seed) - 0.5) * jitter;
    let found = vec4f(away, max(length(away), 1e-5));
    let closer = found.w < near.w;
    next = select(select(next, found, found.w < next.w), near, closer);
    near = select(near, found, closer);
    id = select(id, cell + c, closer);
  }
  return Found(near, next, id, seed);
}
fn turned(lattice: vec3i, p: vec3f, seed: u32) -> vec4f {
  var x = p * 0.5;
  for (var n = 0; n < 9; n++) {
    x = x.yzx * 0.6 + vec3f(lattice) * 0.1 + random(lattice + n, seed) * p.zxy;
    x += abs(x.zxy - 3.0) * 0.2 - max(x.yzx, p) * 0.1;
    x = mix(x, x.zxy * 0.7, 0.3) + min(x.yzx * 0.3, p.zxy);
  }
  return vec4f((p + 2.0).xy, (vec3f(lattice) + x).xy);
}
fn facet(p: vec3f) -> f32 {
  let c = nearest(vec3i(3, -2, 1), p, 2.0, 1.0, 5u);
  return dot(random(c.id, c.seed + 7919u) - 0.5, c.near.xyz);
}
fn plane(p: vec3f) -> f32 {
  let c = turned(vec3i(3), p, 9u);
  return dot(random(vec3i(floor(c.zwz)), 7u), c.xyx);
}
${kernel(`  let p = vec3f(3.17 + f32(id.x) * 0.4371, 7.123 + f32(id.y) * 0.3713, 5.5 + f32(id.x) * 0.111);
  let e = vec3f(u.scale * 0.1, 0.0, 0.0);
  if (id.y > 7u) { return Out(vec4f(plane(p), plane(p + e), plane(p - e), plane(p + e.yxz))); }
  return Out(vec4f(facet(p), facet(p + e), facet(p - e), facet(p + e.yxz) - facet(p - e.yxz)));`)}`,
  },
  {
    // Such calls are lifted out of their statement, from every place where one can stand.
    name: 'large results wherever an expression can stand',
    tolerance: 0,
    // The first row, from the same program in JavaScript.
    expected: [
      2643, 0, 34072, 0, 44923, 0, 35077, 0, 16681, 1, 36263, 0, 54649, 1, 33014, 0, 30303, 2, 34176, 0,
      7039, 3, 35077, 0, 44333, 3, 36575, 0, 16765, 4, 33021, 0, 58979, 4, 31232, 0, 31256, 5, 33073, 0,
      7449, 6, 33839, 0, 45082, 6, 31017, 0, 19055, 7, 31336, 0, 60956, 7, 33073, 0, 33053, 8, 34151, 0,
      9246, 9, 31017, 0,
    ],
    code: `
struct Pair { a: vec4u, count: u32 }
var<private> runs: u32;
fn pair(x: u32) -> Pair {
  runs++;
  if (x == 3u) { return Pair(vec4u(9u, 8u, 7u, 6u), x); }
  return Pair(vec4u(x, x + 1u, x * 3u, runs), x & 3u);
}
fn four(x: vec4u) -> vec4u { return x.wzyx + pair(x.x).a; }
fn step_(state: ptr<function, u32>) -> vec4u { *state = *state * 5u + 1u; return vec4u(*state, 1u, 2u, runs); }
fn table(x: u32) -> array<u32, 3> { return array<u32, 3>(x, x + 5u, pair(x).a.z); }
${
  bits +
  kernel(`  var state = id.x;
  var sum = vec4u(id.x, id.y, 0u, 0u);
  // Reads and effects keep their order from left to right.
  let order = state * 100u + step_(&state).x * 10u + state;
  var list = array<u32, 4>(0u, 0u, 0u, 0u);
  list[state & 3u] += step_(&state).x + (four(sum)).y;
  if ((id.x > 7u && pair(id.y).a.w > 0u) || pair(id.y).count == 3u) { sum.x += 1000u; }
  else if (pair(id.y).count == 2u || (four(sum).z & 1u) == 1u) { sum.y += 77u; }
  else if (id.y == 4u) { sum.z += 5u; }
  else { sum.w += pair(5u).a.y; }
  for (var i = pair(id.y).count; pair(i).count < 3u; i += pair(i).a.y - i) {
    if (i == 1u) { continue; }
    sum.z += i + pair(id.x).a.w;
  }
  var n = 0u;
  while (pair(n).a.x < 5u && n < 20u) { n += pair(n).count + 1u; if (n == 6u) { break; } }
  switch pair(id.x).count {
    case 0u: { sum.y ^= four(vec4u(n)).x; }
    case 1u, 2u: { let t = table(id.y); sum.w += t[pair(id.x).count] + table(n)[id.y % 3u]; }
    default: { _ = pair(1u); }
  }
  loop {
    n++;
    continuing { sum.x += pair(n).a.x; break if pair(n).a.y > 9u; }
  }
  return both(sum.x ^ (sum.y * 31u) ^ (order << 8u), sum.z + sum.w * 7u + runs * 1000u + list[1] + list[3] * 3u);`)
}`,
  },
  {
    name: 'constants made with functions of floats',
    tolerance: 2e-6,
    code: `
const a = vec4f(saturate(1.5), fma(1.0, 2.0, 3.0), ldexp(1.5, 3), quantizeToF16(1.25));
const b = vec4f(reflect(vec2f(1, 2), vec2f(0, 1)), refract(normalize(vec2f(1, -1)), vec2f(0, 1), 0.5));
const c = vec4f(modf(-2.75).fract, modf(vec2f(3.5, -1.25)).whole, frexp(-10.0).fract);
const d = vec4f(faceForward(vec3f(1, 2, 3), vec3f(0, 0, 1), vec3f(0, 0, 1)), f32(frexp(0.3).exp));
const e = vec4f(unpack4x8snorm(0x8180ff7fu).xyz, unpack2x16float(0x3c00c000u).x);
const f = vec4f(determinant(mat3x3f(2, 1, 0, 1, 3, 1, 0, 1, 4)), determinant(mat2x2f(1, 2, 3, 4)), unpack2x16snorm(0x7fff8001u));
const turn = mat3x3f(0, 1, 0, -1, 0, 0, 0, 0, 1);
const g = turn * mat3x3f(1, 2, 3, 4, 5, 6, 7, 8, 9);
const h = vec3f(1, 2, 3) * turn + transpose(mat2x3f(1, 2, 3, 4, 5, 6))[1].xyy;
var<private> i: f32 = smoothstep(0.0, 2.0, 0.5) + exp2(3.0) + log2(8.0) + unpack4x8unorm(255u).x;
${kernel(`  const table = array(a, b, c, d, e, f, vec4f(g[0], g[1].x), vec4f(h, g[2].z));
  let x = f32(id.x) * 0.25;
  i += x;
  return Out(table[id.y & 7u] * (1.0 + x) + i);`)}`,
  },
  {
    name: 'constants made with functions of bits',
    tolerance: 0,
    code: `
const a = vec4u(countOneBits(0xf0f0u), reverseBits(6u), firstLeadingBit(0x1234u), firstTrailingBit(0x1230u));
const b = vec4i(firstLeadingBit(-5), countLeadingZeros(16), countTrailingZeros(0), countOneBits(-1));
const c = vec4u(extractBits(0xabcdu, 4u, 8u), insertBits(0xffffu, 0u, 4u, 4u), pack4x8unorm(vec4f(1, 0.5, 0, 0.25)), pack4x8snorm(vec4f(-1, 1, 0.5, -0.25)));
const d = vec4i(extractBits(-1234, 3u, 6u), insertBits(-1, 5, 28u, 4u), dot4I8Packed(0xff01u, 0x0203u), abs(-7));
const e = vec4u(pack2x16float(vec2f(1, -2)), pack2x16unorm(vec2f(0.25, 1)), pack2x16snorm(vec2f(-1, 0.5)), dot4U8Packed(0xff01u, 0x0203u));
const f = vec4u(pack4xI8(vec4i(-1, 2, -3, 4)), pack4xU8(vec4u(1, 2, 3, 260)), pack4xI8Clamp(vec4i(-500, 500, 1, 2)), pack4xU8Clamp(vec4u(500, 2, 3, 4)));
const g = vec4u(unpack4xU8(0x80ff0102u)) + bitcast<vec4u>(unpack4xI8(0x80ff0102u));
var<private> h: vec4u = reverseBits(vec4u(1, 2, 3, 0xffffffffu)) ^ (a << vec4u(1u));
${
  bits +
  kernel(`  const table = array<vec4u, 8>(a, bitcast<vec4u>(b), c, bitcast<vec4u>(d), e, f, g, vec4u(1));
  h.x += id.x;
  let v = table[id.y & 7u] ^ select(h, vec4u(id.x), id.x > 7u);
  return both(v.x ^ (v.y * 3u), v.z ^ (v.w * 5u));`)
}`,
  },
  {
    name: 'constants made of structs',
    tolerance: 1e-6,
    expected: [4, 1.5, 0.75, 9],
    code: `
struct Sun { direction: vec3f, strength: f32 }
struct Sky { sun: Sun, tints: array<vec3f, 2>, on: bool, layers: array<Sun, 2>, turn: mat2x2f }
const sun = Sun(vec3f(0, 1, 0), 2.0);
const sky = Sky(sun, array(vec3f(1), vec3f(0.5, 0.25, 0)), true, array(sun, Sun(vec3f(3), sun.strength + 1.0)), mat2x2f(1, 2, 3, 4));
const doubled = sky.sun.strength * 2.0;
const inner = sky.layers[1].direction.x * sky.layers[1].strength;
const size = u32(sky.tints[1].x * 4.0) + select(0u, 1u, sky.on);
const empty = Sky();
const steps = array<f32, size>(1, 2, 3);
var<private> current: Sky = sky;
const_assert size == 3u && !empty.on;
${kernel(`  const local = Sun(sky.sun.direction * 0.5, sky.turn[1].y);
  current.layers[id.x & 1u].strength += f32(id.x);
  let picked = sky.layers[id.y & 1u];
  return Out(vec4f(doubled + current.layers[0].strength - 2.0 + empty.sun.strength, local.direction.y + steps[id.y % size] * f32(id.x + 1u) + f32(id.y) * 0.5 ,
    current.tints[1].y + 0.5 + picked.direction.x, inner + f32(id.x) * picked.strength * local.strength));`)}`,
  },
  {
    name: 'loops inside loops with every way out',
    tolerance: 0,
    code: `
fn search(limit: i32, start: i32) -> i32 {
  var steps = 0;
  for (var y = start; ; y++) {
    var x = 0;
    loop {
      if (x > y) { break; }
      steps++;
      if ((x * y + start) % 17 == 13) { return steps * 100 + x; }
      if (steps > limit) { return -steps; }
      if (x == 3) { x = 5; continue; }
      continuing {
        for (var k = 0; k < 2; k++) { if (k == 1 && x == 7) { continue; } x += 1 - k; }
        break if x > 11;
      }
    }
    while (true) {
      x -= 2;
      if (x < 0) { break; }
      switch (x & 3) {
        case 0: { continue; }
        case 1: { loop { steps += 2; if (steps % 3 == 0) { break; } } }
        default: { if (x > 6) { break; } steps++; }
      }
    }
  }
}
fn early(n: u32) -> u32 {
  var total = 0u;
  for (var i = 0u; i < 4u; i++) {
    for (var j = 0u; j < 4u; j++) {
      if (i * j == n) { break; }
      if ((i + j) % 3u == n % 3u) { continue; }
      if (total > 20u) { return total + 100u; }
      total += i * 2u + j;
    }
  }
  return total;
}
${kernel(`  var both_ = vec2u(0u);
  for (var i = vec2u(id.xy); any(i > vec2u(0u)); i = i >> vec2u(1u)) { both_ += i; }
  var odd = 0;
  for (var i = 10; i > 0; i -= 3) { let i = i * 2; odd += i; }
  return Out(vec4f(f32(search(60, i32(id.x))), f32(search(200, i32(id.y) + 3)), f32(early(id.x) + early(id.y) * 256u), f32(both_.x * 64u + both_.y) + f32(odd)));`)}`,
  },
  {
    name: 'order of calls with effects',
    uses: ['test.hash'],
    tolerance: 0,
    code: `
var<private> trace: u32;
fn mark(n: u32) -> u32 { trace = trace * 5u + n; return n; }
fn yes(n: u32) -> bool { trace = trace * 5u + n; return true; }
fn join(a: f32, b: f32, c: f32) -> f32 { return a + b * 2.0 + c * 4.0; }
${kernel(`  var seed = id.x + id.y * 97u;
  let point = vec3f(next(&seed), next(&seed), next(&seed));
  let sum = next(&seed) - next(&seed) * 0.5;
  let joined = join(next(&seed), next(&seed), next(&seed));
  var list = array<u32, 4>(mark(1u), mark(2u), mark(3u), mark(4u));
  list[mark(1u)] = mark(3u);
  list[mark(2u)] += mark(2u);
  if (yes(1u) || yes(2u)) { _ = mark(4u); }
  if (id.x > 4u && yes(2u)) { _ = mark(3u); }
  let chosen = select(mark(1u), mark(2u), yes(3u));
  return Out(vec4f(point.x + point.y * 2.0 + point.z * 4.0, sum + joined, f32(trace % 65536u), f32(trace >> 16u) + f32(list[1] * 10u + list[2] + chosen * 100u)));`)}`,
  },
  {
    name: 'storing through every kind of place',
    tolerance: 0,
    code: `
struct Cell { mass: vec4u, axis: mat3x3f, near: array<vec2i, 4> }
struct Grid { cells: array<Cell, 3>, total: u32 }
var<private> grid: Grid;
var<private> stack: array<u32, 8>;
var<private> top: i32;
fn push(value: u32) { stack[top] = value; top++; }
fn pop() -> u32 { top--; return stack[top]; }
fn fill(cell: ptr<private, Cell>, x: u32) {
  (*cell).mass[x & 3u] |= 1u << x;
  cell.mass.y <<= 2u; cell.mass.z = x; cell.mass.z >>= 1u; cell.mass.w ^= 0xffu; cell.mass %= vec4u(100u);
  cell.near[x & 3u].y -= i32(x) * 3; cell.near[1] /= vec2i(2); cell.near[2].x %= 3;
  cell.axis[1][x % 3u] = f32(x); cell.axis[2] += vec3f(1, 2, 3); cell.axis *= 2.0;
}
fn halve(value: ptr<function, vec3f>) { *value *= 0.5; }
fn copy(given: array<vec2i, 4>) -> array<vec2i, 4> { var made = given; made[0] = given[3]; return made; }
${kernel(`  for (var i = 0u; i < 3u; i++) { fill(&grid.cells[i], id.x + i); }
  let cell = &grid.cells[id.y % 3u];
  let axis = &(*cell).axis;
  (*axis)[0].z = 9.0;
  var column = (*axis)[1];
  halve(&column);
  var near = copy(cell.near);
  near[1].x = 40;
  push(id.x); push(id.y); push(3u);
  while (top > 0) { grid.total = grid.total * 3u + pop(); }
  let kept = grid.cells;
  grid = Grid();
  let sum = kept[id.y % 3u].mass;
  return Out(vec4f(f32(sum.x + sum.y * 2u + sum.z * 4u + sum.w * 8u), column.x + column.y * 2.0 + column.z * 4.0 + kept[1].axis[0].z + kept[1].axis[2].y,
    f32(near[0].y + near[1].x + near[2].x * 3 + cell.near[3].y), f32(grid.total + grid.cells[1].mass.x + stack[2])));`)}`,
  },
  {
    name: 'bits of visibility buffers and Morton codes',
    tolerance: 0,
    code: `
fn part(x: u32) -> u32 {
  var v = x & 0x3ffu;
  v = (v | (v << 16u)) & 0x030000ffu; v = (v | (v << 8u)) & 0x0300f00fu;
  v = (v | (v << 4u)) & 0x030c30c3u; v = (v | (v << 2u)) & 0x09249249u;
  return v;
}
fn morton(p: vec3u) -> u32 { return part(p.x) | (part(p.y) << 1u) | (part(p.z) << 2u); }
fn high(a: u32, b: u32) -> u32 {
  let x = vec2u(a & 0xffffu, a >> 16u); let y = vec2u(b & 0xffffu, b >> 16u);
  let low = x.x * y.x; let mid = x.y * y.x + (low >> 16u); let other = x.x * y.y + (mid & 0xffffu);
  return x.y * y.y + (mid >> 16u) + (other >> 16u);
}
fn pack(cluster: u32, triangle: u32, depth: f32) -> vec2u {
  return vec2u(insertBits(triangle, cluster, 7u, 25u), bitcast<u32>(depth) ^ select(0u, 0x80000000u, depth < 0.5));
}
fn octahedral(n: vec3f) -> u32 {
  let p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
  let q = select((1.0 - abs(p.yx)) * select(vec2f(-1), vec2f(1), p >= vec2f(0)), p, n.z >= 0.0);
  let r = vec2i(round(q * 511.0)) + 512;
  return u32(r.x) | (u32(r.y) << 10u);
}
${
  bits +
  kernel(`  let code = morton(vec3u(id.xy * 63u, id.x ^ id.y));
  let id_ = pack(code & 0x1ffffffu, id.x * 8u, f32(id.y) / 16.0);
  let cluster = extractBits(id_.x, 7u, 25u); let triangle = id_.x & 127u;
  let wide = high(code * 0x9e3779b9u, 0xdeadbeefu);
  let first = firstTrailingBit(~(code | 0xffu)); let mask = (1u << (id.x * 2u)) - 1u;
  let n = octahedral(normalize(vec3f(vec2f(id.xy) - 7.4, f32(i32(id.x) - 5) + 0.3)));
  let signed = (i32(code) - 70000) * -30001; let rem = signed % 1000 + (signed >> 5u) / -7;
  return both(cluster ^ (triangle << 25u) ^ wide ^ (first << 3u), (id_.y + mask) ^ n ^ bitcast<u32>(rem));`)
}`,
  },
  {
    name: 'a march through clouds',
    reads: everyShape.slice(0, 3),
    samplers: { tiled: { ...smooth, address: 'repeat' }, smooth_: smooth },
    uses: ['test.noise'],
    tolerance: 2e-2,
    code: `
struct Medium { scatter: vec3f, extinction: f32, phase: array<f32, 2> }
struct March { light: vec3f, through: f32, depth: f32 }
const pi = 3.14159265;
const spheres = array(vec4f(0, 1, 6, 2), vec4f(2, 0, 9, 3), vec4f(-3, 1, 8, 1.5));
fn phase(cosine: f32, g: f32) -> f32 { let k = 1.0 + g * g - 2.0 * g * cosine; return (1.0 - g * g) / (4.0 * pi * k * sqrt(k)); }
fn remap(x: f32, a: vec2f, b: vec2f) -> f32 { return b.x + (x - a.x) / (a.y - a.x) * (b.y - b.x); }
fn density(noise_: texture_3d<f32>, s: sampler, p: vec3f, lod: f32) -> f32 {
  var shape = 0.0;
  for (var i = 0; i < 3; i++) { shape = max(shape, 1.0 - length(p - spheres[i].xyz) / spheres[i].w); }
  if (shape <= 0.0) { return 0.0; }
  let low = textureSampleLevel(noise_, s, p * 0.11, lod);
  let erosion = dot(low.gba, vec3f(0.625, 0.25, 0.125));
  return saturate(remap(shape, vec2f(erosion * 0.4, 1.0), vec2f(0, 1))) * (0.5 + noise(p) * 0.5);
}
fn medium(p: vec3f, d: f32, cosine: f32) -> Medium {
  let tint = textureSampleLevel(layers, smooth_, fract(p.xz * 0.05), 1, 0).rgb;
  return Medium(mix(vec3f(0.9), tint, 0.3), max(d * 1.5, 1e-4), array(phase(cosine, 0.6), phase(cosine, -0.2)));
}
fn march(origin: vec3f, direction: vec3f, jitter: f32) -> March {
  var made = March(vec3f(), 1.0, 0.0); var weight = 0.0; let count = 24u;
  for (var i = 0u; i < count; i++) {
    let t = 2.0 + (f32(i) + jitter) * 0.45; let p = origin + direction * t;
    let d = density(volume, tiled, p, 0.0);
    if (d <= 0.0) { continue; }
    let m = medium(p, d, direction.y);
    var optical = 0.0;
    for (var k = 1; k <= 3; k++) { optical += density(volume, tiled, p + u.axis * f32(k) * 0.4, 0.0) * 0.4; }
    let sun = exp(-optical) * (m.phase[0] + 0.5 * m.phase[1]);
    let step = exp(-m.extinction * 0.45);
    made.light += made.through * m.scatter * sun * (1.0 - step); made.through *= step;
    made.depth += t * made.through; weight += made.through;
    if (made.through < 0.02) { made.through = 0.0; break; }
  }
  made.depth = select(0.0, made.depth / weight, weight > 0.0);
  return made;
}
${kernel(`  let uv = (vec2f(id.xy) + 0.5) / 16.0 * 2.0 - 1.0;
  let result = march(vec3f(0, 0.5, 0), normalize(vec3f(uv.x, -uv.y, 1.5)), fract(52.9829189 * fract(dot(vec2f(id.xy), vec2f(0.06711056, 0.00583715)))));
  return Out(vec4f(result.light.rg * 4.0, result.through, result.depth * 0.1));`)}`,
  },
  {
    name: 'a step of a fluid on a staggered grid',
    reads: [read('in.float', 'other'), color],
    tolerance: 1e-3,
    code: `
fn wrap(p: vec2i, size: vec2i) -> vec2i { return ((p % size) + size) % size; }
fn cell(map: texture_2d<f32>, p: vec2i) -> vec4f { let size = vec2i(textureDimensions(map, 0)); return textureLoad(map, clamp(p, vec2i(0), size - 1), 0); }
fn smooth_at(map: texture_2d<f32>, p: vec2f) -> vec4f {
  let q = p - 0.5; let base = vec2i(floor(q)); let f = fract(q);
  var sum = vec4f();
  for (var i = 0; i < 4; i++) { let o = vec2i(i & 1, i >> 1u); let w = select(1.0 - f, f, o == vec2i(1)); sum += cell(map, base + o) * w.x * w.y; }
  return sum;
}
fn limits(map: texture_2d<f32>, p: vec2i) -> array<vec4f, 2> {
  var range = array(vec4f(1e30), vec4f(-1e30));
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let v = cell(map, p + vec2i(x, y)); range[0] = min(range[0], v); range[1] = max(range[1], v);
  } }
  return range;
}
${kernel(`  let p = vec2i(id.xy) % 9 - 2;
  let speed = cell(other, p).xy * 0.02;
  let back = smooth_at(color, vec2f(p) + 0.5 - speed);
  let range = limits(color, vec2i(vec2f(p) - speed));
  let sides = vec4f(cell(other, p - vec2i(1, 0)).x, cell(other, p + vec2i(1, 0)).x, cell(other, p - vec2i(0, 1)).y, cell(other, p + vec2i(0, 1)).y);
  let divergence = (sides.y - sides.x + sides.w - sides.z) * 0.005;
  var pressure = array<f32, 9>();
  for (var n = 0; n < 6; n++) { let old = pressure; for (var i = 0; i < 9; i++) {
    let at = vec2i(i % 3, i / 3); var sum = 0.0;
    for (var k = 0; k < 4; k++) { let o = array(vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1))[k]; let q = wrap(at + o, vec2i(3)); sum += old[q.x + q.y * 3]; }
    pressure[i] = (sum - divergence * f32(i - 4)) * 0.25;
  } }
  return Out(clamp(back, range[0], range[1]) + vec4f(pressure[id.x % 9u], divergence, 0, 0));`)}`,
  },
  {
    name: 'probes, reservoirs and spherical harmonics',
    reads: [read('in.sky', 'sky'), read('in.items', 'items'), read('in.layers', 'layers')],
    samplers: { smooth_: smooth, sharp: {} },
    uses: ['test.hash'],
    tolerance: 8e-3,
    code: `
struct Harmonics { terms: array<vec4f, 4> }
struct Reservoir { light: u32, count: u32, sum: f32, weight: f32 }
fn basis(n: vec3f) -> vec4f { return vec4f(0.282095, 0.488603 * n.y, 0.488603 * n.z, 0.488603 * n.x); }
fn add(sh: ptr<function, Harmonics>, n: vec3f, value: vec3f) {
  let b = basis(n);
  for (var i = 0u; i < 4u; i++) { (*sh).terms[i] += vec4f(value, 1.0) * b[i]; }
}
fn irradiance(sh: Harmonics, n: vec3f) -> vec3f {
  const scale = vec4f(3.141593, 2.094395, 2.094395, 2.094395); let b = basis(n) * scale;
  return mat4x3f(sh.terms[0].xyz, sh.terms[1].xyz, sh.terms[2].xyz, sh.terms[3].xyz) * b;
}
fn frame_of(n: vec3f) -> mat3x3f {
  let s = select(-1.0, 1.0, n.z >= 0.0); let a = -1.0 / (s + n.z); let b = n.x * n.y * a;
  return mat3x3f(vec3f(1.0 + s * n.x * n.x * a, s * b, -s * n.x), vec3f(b, s + n.y * n.y * a, -n.y), n);
}
fn update(r: ptr<function, Reservoir>, light: u32, weight: f32, random: f32) -> bool {
  r.sum += weight; r.count++;
  if (random * r.sum >= weight) { return false; }
  r.light = light; return true;
}
fn target_of(list: ptr<storage, array<Item>, read>, i: u32) -> f32 { return abs(list[i].position.x) + 0.1; }
${kernel(`  var seed = id.x * 31u + id.y * 1009u + 7u;
  let n = normalize(vec3f(vec2f(id.xy) - 7.3, 4.0));
  let basis_ = frame_of(n);
  var sh: Harmonics;
  for (var i = 0u; i < 16u; i++) {
    let e = vec2f(next(&seed), next(&seed)); let r = sqrt(e.x); let a = 6.2831853 * e.y;
    let d = basis_ * vec3f(r * cos(a), r * sin(a), sqrt(max(0.0, 1.0 - e.x)));
    add(&sh, d, textureSampleLevel(sky, sharp, vec3f(0.9, 0.1, 0.2) + d * 0.05, 0.0).rgb / 16.0);
  }
  var kept = Reservoir(0xffffffffu, 0u, 0.0, 0.0);
  for (var i = 0u; i < 12u; i++) { let light = min(u32(next(&seed) * 40.0), 39u); if (!update(&kept, light, target_of(&items, light), next(&seed))) { continue; } }
  kept.weight = kept.sum / (f32(kept.count) * target_of(&items, kept.light));
  let probe = textureSampleLevel(layers, smooth_, (n.xy * 0.5 + 0.5) * 0.75 + 0.125, id.x % 3u, 0.0);
  return Out(vec4f(irradiance(sh, n).xy + probe.xy, kept.weight, f32(kept.light)));`)}`,
  },
  {
    name: 'every shape of texture through functions',
    reads: everyShape,
    samplers: { smooth_: smooth, sharp: {}, tiled: { ...smooth, address: 'repeat' } },
    tolerance: 8e-3,
    code: `
fn flat_(t: texture_2d<f32>, s: sampler, uv: vec2f, lod: f32) -> vec4f { return textureSampleLevel(t, s, uv, lod) + textureSampleGrad(t, s, uv, vec2f(0.11, 0.01), vec2f(0.02, 0.09), vec2i(1, 0)); }
fn stack_(t: texture_2d_array<f32>, s: sampler, uv: vec2f, layer: i32) -> vec4f {
  let top = i32(textureNumLayers(t)) - 1;
  return textureSampleLevel(t, s, uv, min(layer, top), 0.0) + textureSampleLevel(t, s, uv, 1, 0.0, vec2i(-1, 1)) + textureGather(2, t, s, uv, u32(top), vec2i(1, 0));
}
fn solid(t: texture_3d<f32>, s: sampler, p: vec3f) -> vec4f { let size = textureDimensions(t, 0u); return textureSampleLevel(t, s, p, 0.0, vec3i(1, 0, -1)) + textureSampleGrad(t, s, p, vec3f(0.01), vec3f(0.02)) + textureLoad(t, vec3u(p * vec3f(size)) % size, 0); }
fn around(t: texture_cube<f32>, s: sampler, n: vec3f) -> vec4f { return textureSampleGrad(t, s, n, vec3f(0.01), vec3f(0.01)) + textureSampleLevel(t, s, -n, 0.0); }
fn both_of(t: texture_2d<f32>, s: sampler, uv: vec2f) -> vec4f { return flat_(t, s, uv, 0.5) - flat_(t, s, uv * 0.5, 1.0); }
fn number(t: texture_2d<u32>, s: sampler, uv: vec2f) -> vec4f { return vec4f(textureGather(0, t, s, uv) % 13u) + vec4f(textureLoad(t, vec2i(uv * 5.0), 0) >> vec4u(28u)); }
${kernel(`  let uv = (vec2f(id.xy) + 0.37) / 16.0;
  // The direction stays off the edges between faces, where filters differ by a texel.
  let n = vec3f(0.95, uv * 0.9 - 0.45);
  var c = both_of(color, smooth_, uv) + both_of(color, tiled, uv * 2.0 + 0.01) + stack_(layers, tiled, uv, i32(id.x));
  switch (id.y & 3u) {
    case 0u: { c += solid(volume, smooth_, vec3f(uv, 0.3)); }
    case 1u: { c += around(sky, sharp, n); }
    case 2u: { c += number(ids, sharp, uv * 0.9 + 0.05); }
    default: { c += solid(volume, tiled, vec3f(uv.y, uv) * 1.7); }
  }
  return Out(c);`)}`,
  },
  {
    name: 'soft shadows from cascades and cubes',
    reads: shadows,
    samplers: {
      test: { filter: 'linear', compare: 'greater-equal' },
      hard: { compare: 'less-equal' },
      sharp: {},
    },
    tolerance: 1e-2,
    code: `
const disk = array(vec2f(-0.94, -0.39), vec2f(0.94, -0.76), vec2f(-0.09, 0.92), vec2f(0.34, 0.29));
fn blockers(map: texture_depth_2d, s: sampler, uv: vec2f, depth: f32) -> vec2f {
  var found = vec2f();
  for (var i = 0; i < 4; i++) { let d = textureSampleLevel(map, s, uv + disk[i] * 0.1, 0); if (d > depth) { found += vec2f(d, 1); } }
  let near = textureGather(map, s, uv);
  return found + vec2f(dot(near, vec4f(1)), 4);
}
fn filtered(map: texture_depth_2d_array, s: sampler_comparison, uv: vec2f, layer: u32, depth: f32, radius: f32) -> f32 {
  var sum = 0.0;
  for (var i = 0u; i < 4u; i++) { sum += textureSampleCompareLevel(map, s, uv + disk[i] * radius, layer, depth); }
  return sum * 0.25 + dot(textureGatherCompare(map, s, uv, i32(layer), depth), vec4f(0.1, 0.2, 0.3, 0.4));
}
fn point(map: texture_depth_cube, s: sampler_comparison, d: vec3f, depth: f32) -> f32 { return textureSampleCompareLevel(map, s, d, depth); }
${kernel(`  let uv = (vec2f(id.xy) + 0.53) / 16.0; let depth = f32(id.x * 7u % 16u) / 16.0 + 0.0123;
  let found = blockers(shadow_value, sharp, uv, depth); let size = vec2f(textureDimensions(cascades)) * f32(textureNumLayers(cascades));
  let a = filtered(cascades, test, uv, id.y & 1u, depth, found.x / found.y * 0.1);
  let b = point(cube_shadow, hard, vec3f(0.95, uv * 0.8 - 0.4), depth);
  return Out(vec4f(found, a, b + size.x + textureSampleCompareLevel(shadow, test, uv, depth) + textureLoad(cascades, id.xy / 2u, 1, 0)));`)}`,
  },
  {
    name: 'matrices that are not square',
    tolerance: 2e-5,
    code: `
fn skin(rows: mat3x4f, p: vec3f) -> vec3f { return (vec4f(p, 1.0) * rows).xyz; }
fn affine(m: mat4x4f) -> mat3x4f { let t = transpose(m); return mat3x4f(t[0], t[1], t[2]); }
fn cofactor(m: mat3x3f) -> mat3x3f { return mat3x3f(cross(m[1], m[2]), cross(m[2], m[0]), cross(m[0], m[1])); }
${kernel(`  let p = vec3f(vec2f(id.xy) * 0.3, 1.0);
  var a = mat2x3f(p, p.zxy); let b = mat3x2f(1, 2, 3, 4, 5, 6); var c = mat4x2f();
  c[id.x & 3u] = p.xy; c[1][id.y & 1u] -= 2.0; a[1].y *= 3.0;
  let ab = a * b; let ba = b * a; let cd = c * transpose(c) + ba * 0.1 - mat2x2f(1, 0, 0, 1);
  var bones = array<mat3x4f, 2>(affine(u.shape), affine(u.poses[1]));
  let posed = skin(bones[id.x & 1u], p) + skin(bones[0] * 0.5 + bones[1] * 0.25, p.zyx);
  let normal = cofactor(u.frame) * p + (p * ab) * 0.01;
  return Out(vec4f(posed, 0) + vec4f(cd[0], cd[1]) + vec4f(normal, dot(ab[2], vec3f(1, 2, 3)) + (vec2f(1, 2) * b).z));`)}`,
  },
  {
    name: 'literals and shadowed names',
    tolerance: 1e-6,
    code: `
const small = 0x1p-3 + 1.5e-1f + .25 + 1f + 0X1.8p1;
const id = 3;
alias Real = f32; alias Pair = vec2<Real>;
fn twice(small: f32) -> f32 { let twice = small * 2.0; return twice; }
fn kernel(at: vec3u) -> Out {
  var id = f32(at.x) + f32(id); { let id = id * 2.0; { var id = vec2f(id); id.x += 1.0; if (id.x > 9.0) { let id = 5u; return Out(vec4f(f32(id), small, twice(small), 1)); } } id_(&total); }
  id += f32(-0x10 + 0xFFi - -1); let v = vec4(at.xy, 1u, 0x7fffffffu) >> vec4(1u);
  return Out(vec4f(id, Pair(1, 2).y * Real(v.w), f32(-2147483648 + i32(at.y)), f32(v.x) + total + f32(4294967295u - at.x)));
}
var<private> total: f32;
fn id_(sum: ptr<private, f32>) { *sum += 1.0; }`,
  },
  {
    name: 'compound assignments to places that functions find',
    tolerance: 0,
    code: `${bits}
struct Cell { counts: array<u32, 4>, sum: vec3i }
fn next(state: ptr<function, u32>) -> u32 { *state = *state * 5u + 1u; return *state & 3u; }
${kernel(`  var state = id.x + id.y * 16u; var cells = array<Cell, 4>(); var rows = mat2x2f(1, 2, 3, 4);
  for (var i = 0u; i < 6u; i++) {
    cells[next(&state)].counts[next(&state)] += i + 1u;
    cells[next(&state)].counts[next(&state)] <<= next(&state);
    cells[next(&state)].counts[i & 3u] >>= 1u;
    cells[next(&state)].sum[next(&state) % 3u] /= i32(next(&state)) - 1;
    cells[next(&state)].sum -= vec3i(i32(i), 7, -3);
    cells[next(&state)].sum %= vec3i(5, i32(id.x) - 3, -1);
    cells[next(&state)].counts[2]++;
  }
  var hash = state;
  for (var i = 0; i < 16; i++) { hash = hash * 31u + cells[i >> 2u].counts[i & 3] + bitcast<u32>(cells[i & 3].sum[i % 3]); }
  return both(hash, state);`)}`,
  },
  {
    // Metal divides such constants into random numbers unless the printer hides them.
    name: 'fixed-point reciprocals of large constants',
    tolerance: 0,
    code: `${bits}
${kernel(`  let shift = (id.x + id.y * 3u) & 31u; let negative = -3i;
  let a = 0xffffffffu / (2654435769u >> shift); let b = 0xfffffff0u % (2654435769u >> shift);
  let c = u32(negative) / vec2u(id.xy * 7u); let d = u32(negative) % (id.x * 77u + id.y);
  return both(a ^ c.x, b + c.y * 3u + d);`)}`,
  },
]
