import assert from 'node:assert/strict'
import { old, p, read, file } from './common.mjs'

const ref = (ref, port = 'value') => ({ ref, port })
const node = (use, as, options) => ({ use: use + '@1', options: { as, ...options } })
function recover(i, control) {
  const seq = old(p.runs[i], control).bundle.graph.source.program.compose[1].options.body.compose
  const { relief, depthM } = seq.at(-1).options
  const n = seq.findIndex((t) => t.options.as === relief.ref)
  const compose = seq
    .slice(0, n + 1)
    .map(({ use, options: { seed: _, ...options } }) => ({ use, options }))
  return { shape: { compose, relief }, depthM }
}
// Only procedural signals reach the renderer. Observations set scales and pigment endpoints.
export function recipe(i, params) {
  const { shape, depthM } = recover(i, params.base)
  const { compose, relief } = shape
  const opts = (name) => compose.find((c) => c.options.as === name).options
  if (params.brick) {
    const { sx, grout, bevel, variation } = params.brick
    compose.unshift(node('transform', 'brickSpace', { scale: [sx, 1], offsetM: [0, 0], angle: 0 }))
    Object.assign(opts('courses'), {
      at: ref('brickSpace'),
      widthM: 0.0665 * sx,
      mortarM: grout,
      bevelM: bevel,
    })
    opts('faceHeight').opacity = variation
  }
  if (params.grain) Object.assign(opts('grain'), params.grain)
  if (params.stretch) opts('stretch').scale = params.stretch
  if (params.angle) opts('rotation').angle = params.angle
  if (params.plank) opts('reliefField').opacity = params.plank
  if (params.faces) {
    const blend = compose.pop()
    compose.push(node('smooth', 'rings', { from: ref('grain'), low: -0.55, high: 0.43 }))
    Object.assign(blend.options, { mode: 'multiply', top: ref('rings') })
    compose.push(blend)
  }
  const layers = []
  const layer = () => {
    const compose = []
    const l = { compose }
    layers.push(l)
    return l
  }
  let l = layer()
  const add = (use, as, options) => {
    l.compose.push(node(use, as, options))
    return ref(as)
  }
  function noise(as, sizeM, seedOffset, octaves = 1, basis = 'simplex') {
    const signal = add('noise', as + 'Raw', { sizeM, seedOffset, octaves, basis, gain: 0.6 })
    return add('remap', as, { from: signal, source: [-0.93, 0.93], target: [0, 1] })
  }
  const mix = (as, base, top, opacity) => add('blend', as, { base, top, opacity, mode: 'alpha' })
  const invert = (as, from) => add('remap', as, { from, source: [0, 1], target: [1, 0] })
  if (params.amp) {
    const amount = noise('pits', params.pits, 113, 2, params.pitBasis)
    l.displace = { amount, amplitudeM: params.amp }
    l = layer()
  }
  const [large, small, smallShare, independent, share, reverse, yr, hr] = params.appearance
  const body = noise('veins', large, 265, 3)
  const fine = noise('dust', small, 333)
  const composite = mix('patina', body, fine, smallShare)
  let pigment = composite
  if (yr)
    pigment = mix('colorMask', composite, yr > 0 ? relief : invert('valleys', relief), Math.abs(yr))
  l = layer()
  const extra = noise('pores', independent, 522, 2)
  const R = mix('wear', extra, reverse ? invert('darker', composite) : composite, share)
  const relation = hr ? mix('contact', R, hr > 0 ? relief : invert('low', relief), Math.abs(hr)) : R
  const roughness = add('remap', 'matte', { from: relation, source: [0, 1], target: [0.05, 0.95] })
  const { rgb, rgbSD } = read(
    'docs/features/spatial-analysis/evidence-structure/results/' + p.runs[i].run + '/target.json',
  ).target.appearance
  const color = add('pigment', 'albedo', {
    mask: pigment,
    dark: rgb.map((x, k) => Math.max(0, x - 2.8 * rgbSD[k])),
    light: rgb.map((x, k) => Math.min(1, x + 2.8 * rgbSD[k])),
  })
  const coat = { color, roughness, depthM: params.depth ?? depthM, compose: [] }
  return { params, shape, layers, coat }
}
export function calibrated(i, n, multiplier, response) {
  const { spec, fit, data } = read(file(i, n))
  assert.equal(fit.state, 'ok')
  assert.deepEqual(fit.warnings, [])
  const t = data.rows.find((r) => r.id === 'range')
  const k = multiplier ?? t.reference / t.candidate
  spec.coat.depthM *= k
  for (const l of spec.layers) if (l.displace) l.displace.amplitudeM *= k
  spec.layers.push({ compose: [], calibrate: { fit: fit.fit, ...(response && { response }) } })
  return { ...spec, from: n, depthScale: k }
}
// Sizes in metres. Appearance = two pigment scales, blend, roughness scale, shared weight,
// inversion, signed color-to-relief and roughness-to-relief weights.
export const initial = [
  { base: 'B', appearance: [0.18, 0.032, 0.46, 0.037, 0.54, false, -0.04, 0.01] },
  { base: 'B', appearance: [0.15, 0.03, 0.52, 0.034, 0.58, false, -0.02, -0.04] },
  { base: 'S', appearance: [0.127, 0.027, 0.4, 0.025, 0.37, true, 0.14, -0.18] },
  {
    base: 'S',
    brick: { sx: 1.65, grout: 0.007, bevel: 0.003, variation: 0.23 },
    amp: 0.00185,
    pits: 0.014,
    appearance: [0.029, 0.01, 0.48, 0.011, 0.82, false, -0.15, -0.15],
  },
  { base: 'B', appearance: [0.055, 0.037, 0.72, 0.213, 0.35, true, -0.04, 0.01] },
  { base: 'B', appearance: [0.22, 0.032, 0.47, 0.034, 0.34, true, -0.06, 0.04] },
]
