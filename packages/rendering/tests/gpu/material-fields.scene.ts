/** Evaluates the generators at known places. Texel (x, y) of each texture holds the gradient in
 * xyz and the value in w at `probePoint(x, y)`, for a test to compare with the CPU. */
import { frame, present, simpleToneMap, surfaces } from '../../src/features'
import { sceneData, sceneHost, type RenderScene } from '../../src/host'
import { extent, f32, feature, lifetime, pass, render, texture, wgsl, write } from '../../src/index'
import { field, point, type Field } from '@everlight/rendering/material'

export const probeSize = 64
/** A cell in the scene of 1024 m, so that the pattern has to continue across its border. */
export const probeCell = [3, -2, 1] as const
export const probePoint = (x: number, y: number) => [
  1010 + x * 0.4371,
  300.123 + y * 0.3713,
  -20.5 + x * 0.111 + y * 0.077,
]
const at = point.world()
const size = 2
const all = { octaves: 1, size, at }
const cells = field.cells({ size, at, seed: 5 })
const base = field.noise({ size: 4, at, seed: 2 })
const other = field.noise({ size: 3, at, seed: 3 })
/** The fields under test. The first ones have an independent reference on the CPU, the others are
 * checked by comparing their gradient with their own differences. */
export const probes: Readonly<Record<string, Field>> = {
  value: field.noise({ size, at, basis: 'value', seed: 7 }),
  gradient: field.noise({ size, at, basis: 'gradient', seed: 7 }),
  simplex: field.noise({ size, at, basis: 'simplex', seed: 7 }),
  distance: cells.distance,
  edge: cells.edge,
  random: cells.random(1),
  facet: cells.facet(),
  fbm: field.fbm({ ...all, octaves: 5 }),
  ridged: field.ridged({ ...all, octaves: 3 }),
  billow: field.billow({ ...all, octaves: 3 }),
  waves: field.waves({ direction: [1, 0.2, 0.7], length: 3, shift: base, at }),
  stripes: field.stripes({ direction: [0.3, 1, 0], spacing: 5, shift: other, at }).distance,
  contour: field.distanceToZero(field.multiply(field.subtract(field.coordinate('z', at), 1010), 3)),
  line: field.line(field.subtract(field.coordinate('z', at), 1010), 4, 6),
  stripe: field.stripes({ direction: [0.3, 1, 0], spacing: 5, at }).random(),
  tile: field.tiles({ size: [4, 2], shift: 0.5, plane: 'xy', at }).random(),
  tiles: field.tiles({ size: [4, 2], shift: 0.5, plane: 'xy', at }).edge,
  stretched: field.noise({ size, at: point.stretch(at, [0.25, 1, 2]) }),
  warped: field.noise({ size, at: point.warp(at, [base, other, 0]) }),
  product: field.multiply(base, field.add(other, 1.5)),
  quotient: field.divide(base, field.add(other, 2)),
  mixed: field.mix(base, 2, field.remap(other, [-1, 1])),
  shaped: field.power(field.absolute(field.add(base, 2)), 1.7),
  smooth: field.smooth(base, 0.4, -0.3),
  curve: field.curve(base, [
    [-0.8, 0.2],
    [-0.2, 0.9],
    [0.1, 0.4],
    [0.7, 1.1],
  ]),
  softened: field.smoothMinimum(base, other, 0.4),
  clamped: field.clamp(field.subtract(base, other), -0.2, 0.3),
  sine: field.sine(other),
}
/** Prints a field for a kernel, where `p` and `width` stand for the place and the pixel. */
function expression(from: Field): Readonly<{ code: string; uses: string[] }> {
  const names = new Map<Field, string>()
  const lines: string[] = []
  const uses = new Set<string>()
  const visit = (item: Field): string => {
    const known = names.get(item)
    if (known) return known
    const args = (item.args as readonly Field[]).map(visit)
    item.uses?.forEach((id) => uses.add(id))
    const code = item.code
      .replace('point_world(input, pixel)', 'world(p, pixel)')
      .replace(/\$(\d+)/g, (_, i: string) => args[Number(i)])
    const name = `v${names.size}`
    names.set(item, name)
    lines.push(`let ${name} = ${code};`)
    return name
  }
  const last = visit(from)
  return { code: `${lines.join('\n')}\nreturn ${last};`, uses: [...uses] }
}

const probe = (id: string, from: Field, width: number) => {
  const { code, uses } = expression(from)
  return [
    texture(`probe.${id}`, {
      format: 'rgba32float',
      size: extent.fixed(probeSize, probeSize),
      lifetime: lifetime.frame(),
    }),
    texture(`check.${id}`, {
      format: 'rgba32float',
      size: extent.fixed(probeSize, probeSize),
      lifetime: lifetime.frame(),
    }),
    pass.image(`probe.${id}`, {
      effect: true,
      writes: [write(`probe.${id}`, { as: 'jet' }), write(`check.${id}`, { as: 'check' })],
      uniforms: { step: f32(0.004, 'm') },
      program: {
        uses: ['field.values', 'field.points', ...uses],
        code: wgsl`
          fn world(p: vec3f, pixel: f32) -> Point {
            let carry = floor(p / 1024.0);
            return Point(vec3i(${probeCell.join(', ')}) + vec3i(carry), p - carry * 1024.0, vec3f(1024.0),
              mat3x3f(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0), pixel, 0u);
          }
          fn evaluate(p: vec3f, pixel: f32) -> Field {
            ${code}
          }
          fn kernel(id: vec3u) -> Out {
            let at = vec2f(id.xy);
            let p = vec3f(1010.0 + at.x * 0.4371, 300.123 + at.y * 0.3713,
              -20.5 + at.x * 0.111 + at.y * 0.077);
            let f = evaluate(p, ${width.toFixed(6)});
            // The gradient from differences, and the slope that filtering took away.
            let e = u.step;
            let pixel = ${width.toFixed(6)};
            let x = vec3f(e, 0.0, 0.0);
            let y = vec3f(0.0, e, 0.0);
            let z = vec3f(0.0, 0.0, e);
            let differences = vec3f(
              evaluate(p + x, pixel).value - evaluate(p - x, pixel).value,
              evaluate(p + y, pixel).value - evaluate(p - y, pixel).value,
              evaluate(p + z, pixel).value - evaluate(p - z, pixel).value,
            ) / (2.0 * e);
            return Out(vec4f(f.gradient, f.value), vec4f(differences, f.lost));
          }
        `,
      },
    }),
  ]
}
/** Widths of a pixel against a spacing of 2 m: far below it, in the middle of the fade, above it. */
export const faded = { shown: 1e-4, half: 1.2, hidden: 4 } as const
const document = render.define(
  'material.fields',
  sceneData({ textureSize: 4 }),
  frame(),
  surfaces(),
  feature(
    'probes',
    { category: 'debug', description: 'Fields at known places.' },
    ...Object.entries(probes).flatMap(([id, from]) => probe(id, from, faded.shown)),
    ...(['value', 'gradient', 'simplex', 'distance', 'edge', 'facet'] as const).flatMap((id) => [
      ...probe(`${id}.half`, probes[id], faded.half),
      ...probe(`${id}.hidden`, probes[id], faded.hidden),
    ]),
    pass.image('test.black', {
      writes: [write('scene.resolved', { as: 'color', stage: 'resolve' })],
      program: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(0.0)); }',
    }),
  ),
  simpleToneMap(),
  present(),
)
export default {
  document,
  world: {
    id: 'empty',
    revision: 1,
    meshes: [],
    textures: [],
    surfaces: [],
    instances: [],
    lights: [],
    environment: {},
  },
  camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
  size: [16, 16],
  modules: [sceneHost()],
} satisfies RenderScene
