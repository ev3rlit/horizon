import { module } from '../../ir/build'

/**
 * Generate WGSL or GLSL source for sampling, alpha coverage, roughness and glint helpers.
 * For stable instance placement, pass `far_white` the same seed and integer cells as CPU `white`,
 * keeping cell coordinates exactly representable as shader floats.
 * @param language - Match the custom shader's language. Engine modules can link `farSurfaceModule` instead.
 * @returns Standalone functions without an entry point, texture bindings or implicit clock.
 */
export function farSurfaceShader(language: 'wgsl' | 'glsl'): string {
  const wgsl = language === 'wgsl'
  const fn = (name: string, params: Record<string, string>, result: string, body: string) => {
    const args = Object.entries(params)
      .map(([id, t]) => (wgsl ? id + ': ' + t : t + ' ' + id))
      .join(', ')
    return (
      (wgsl ? 'fn ' + name + '(' + args + ') -> ' + result : result + ' ' + name + '(' + args + ')') +
      ' {\n' +
      body +
      '\n}\n'
    )
  }
  const u = wgsl ? 'u32' : 'uint',
    f = wgsl ? 'f32' : 'float',
    v = wgsl ? 'vec2f' : 'vec2',
    i = wgsl ? 'i32' : 'int'
  const uint = wgsl ? 'var' : u,
    scalar = wgsl ? 'var' : f
  return (
    fn(
      'far_mix',
      { key: u },
      u,
      `
  ${uint} a = (key ^ (key >> 16u)) * 0x7feb352du;
  a = (a ^ (a >> 15u)) * 0x846ca68bu;
  return a ^ (a >> 16u);`,
    ) +
    fn(
      'far_white',
      { p: v, seed: u },
      f,
      `
  ${uint} x = ${u}(${i}(floor(p.x)));
  ${uint} y = ${u}(${i}(floor(p.y)));
  return ${f}(far_mix((x * 73856093u) ^ (y * 19349663u) ^ seed) & 0xffffffu) / 16777216.0;`,
    ) +
    fn(
      'far_rank',
      { pixel: v, phase: u, seed: u },
      f,
      `
  ${uint} x = ${u}(${i}(floor(pixel.x))) & 127u;
  ${uint} y = ${u}(${i}(floor(pixel.y))) & 127u;
  ${uint} epoch = phase & 63u;
  ${uint} code = 0u;
  for (${uint} k = 0u; k < 7u; k = k + 1u) {
    ${uint} order = far_mix(seed ^ (x >> 1u) ^ ((y >> 1u) << 7u) ^ (k << 14u));
    ${uint} quadrant = (((x ^ y) & 1u) << 1u) | (y & 1u);
    ${uint} temporalBits = ((epoch & 1u) << 1u) | ((epoch >> 1u) & 1u);
    code = (code << 2u) | ((quadrant ^ order ^ temporalBits) & 3u);
    epoch = epoch >> 2u;
    x = x >> 1u;
    y = y >> 1u;
  }
  return (${f}(code) + 0.5) / 16384.0;`,
    ) +
    fn(
      'far_hash',
      { uv: v, width: f, seed: u },
      f,
      `
  ${scalar} lod = log2(max(width, 0.000000001));
  ${scalar} level = floor(lod);
  if (far_white(uv / exp2(level + 1.0), seed ^ 0x63d83595u) < fract(lod)) { level = level + 1.0; }
  return far_white(uv / exp2(level), seed ^ far_mix(${u}(${i}(level))));`,
    ) +
    fn('far_hit', { area: f, u: f }, 'bool', '  return u < area;') +
    fn(
      'far_roughness',
      { intrinsic: f, variance: v },
      f,
      `
  ${scalar} alpha = intrinsic * intrinsic;
  return sqrt(sqrt(clamp(alpha * alpha + variance.x + variance.y, 0.0, 1.0)));`,
    ) +
    fn(
      'far_glint',
      { amount: f, probability: f, u: f },
      f,
      `
  if (probability <= 0.0) { return 1.0; }
  if (u < probability) { return 1.0 - amount + amount / probability; }
  return 1.0 - amount;`,
    )
  )
}

export const farSurfaceModule = module('far.surface.sampling', {
  description: 'Shared quadrature, mask tests and unresolved reflectance for far surfaces.',
  code: farSurfaceShader('wgsl'),
})
