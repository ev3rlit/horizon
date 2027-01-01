// Experiment-only authoring controls. All geometry, masks and PBR writes are engine nodes.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import * as m from '@everlight/rendering/material'
export const hash = (x) => createHash('sha256').update(x).digest('hex')
const raw = readFileSync(new URL('../pilot.json', import.meta.url))
export const manifest = hash(raw)
assert.equal(manifest, '9f13c1e9edd3913fc4cade83d21a0ab4b3f4de50d3731a6e1f532379d1143717')
export const pilot = JSON.parse(raw)
const host = { functions: m.materialPrimitives, environment: { 'room@1': '1', 'finish@1': '1' } }
export const initial = m.packMaterialGraph(pilot.initial, host).digest
assert.equal(initial, '0e5jgr61hs20topqftj0l8')
const ratio = z.number().min(0).max(1)
const rgb = z.tuple([ratio, ratio, ratio])
const size = z.number().min(0.002).max(5)
export const controls = z.strictObject({
  sizeM: size.default(0.06),
  octaves: z.int().min(1).max(8).default(4),
  gain: ratio.default(0.5),
  basis: z.enum(['simplex', 'value', 'gradient']).default('simplex'),
  depthM: z.number().min(0.00001).max(1).default(0.01),
  spread: z.number().min(0.05).max(3).default(1),
  roughness: ratio.default(0.5),
  dark: rgb.default([0.18, 0.18, 0.18]),
  light: rgb.default([0.18, 0.18, 0.18]),
  stretch: z.number().min(0.05).max(20).default(1),
  angle: z.number().min(-180).max(180).default(0),
  brick: z
    .strictObject({
      widthM: size,
      heightM: size,
      shift: ratio,
      mortarM: z.number().min(0.0002).max(0.1),
      mix: ratio,
    })
    .optional(),
})
export const defaults = controls.parse({})
function graph(params, seed) {
  const g = structuredClone(pilot.initial)
  const body = g.source.program.compose[1].options.body
  const [noise, smooth, surface] = body.compose
  const ref = (ref, port = 'value') => ({ ref, port })
  const compose = []
  function add(use, as, options) {
    compose.push({ use: use + '@1', options: { as, ...options } })
    return ref(as)
  }
  const p = controls.parse(params)
  let at
  if (p.angle)
    at = add('transform', 'rotation', {
      scale: [1, 1],
      angle: (p.angle * Math.PI) / 180,
      offsetM: [0, 0],
    })
  if (p.stretch !== 1)
    at = add('transform', 'stretch', {
      scale: [1 / p.stretch, 1],
      offsetM: [0, 0],
      angle: 0,
      ...(at && { at }),
    })
  Object.assign(noise.options, { seed, sizeM: p.sizeM, octaves: p.octaves, ...(at && { at }) })
  if (p.gain !== 0.5) noise.options.gain = p.gain
  if (p.basis !== 'simplex') noise.options.basis = p.basis
  Object.assign(smooth.options, { low: -p.spread, high: p.spread })
  compose.push(noise, smooth)
  let relief = ref('relief')
  if (p.brick) {
    const { mix, ...dims } = p.brick
    add('brickPattern', 'courses', {
      ...dims,
      seed,
      ...(at && { at }),
      bevelM: dims.mortarM * 0.45,
      chipM: dims.mortarM * 0.13,
    })
    const left = add('combine', 'texture', { op: 'multiply', left: relief, right: 1 - mix })
    const right = add('combine', 'block', { op: 'multiply', left: ref('courses', 'brick'), right: mix })
    relief = add('combine', 'blend', { op: 'add', left, right })
  }
  const color = p.dark.every((v, i) => v === p.light[i])
    ? p.dark
    : add('pigment', 'tint', { mask: relief, dark: p.dark, light: p.light })
  Object.assign(surface.options, { depthM: p.depthM, color, roughness: p.roughness, relief })
  compose.push(surface)
  body.compose = compose
  return g
}
assert.deepEqual(graph({}, 7), pilot.initial)
export function document(params, seed, extentM, side = 128) {
  const bundle = m.packMaterialGraph(graph(params, seed), host)
  const render = { width: side, height: side, extentM }
  return { bundle, render }
}
export function bake(doc) {
  const { bundle, render } = doc
  const { plan, valid } = m.restoreMaterialGraph(bundle, host, bundle.digest).read()
  assert.ok(valid && plan && plan.steps.every((step) => !step.reads.length && step.op !== 'imageMask'))
  assert.deepEqual(bundle.graph.source.bindings, [])
  const tile = m.bakeMaterial(plan.surface, render)
  const bytes = Buffer.concat(tile.planes.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)))
  return { bytes, surface: m.materialSpatialTile(tile, render.extentM, bundle.digest, 'valid') }
}
