// Round 04, after the blind vote. Inputs are submitted material graphs only.
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import {
  createMaterialGraph,
  packMaterialGraph,
  materialPrimitives,
} from '@everlight/rendering/material'
import { unpack } from './common.mjs'
const [fabric, sewing, dest, gain = '136'] = process.argv.slice(2)
const [a, b] = [fabric, sewing].map((path) => JSON.parse(readFileSync(path)))
for (const doc of [a, b]) unpack(doc, 0.1)
assert.ok(Number.isFinite(+gain) && +gain >= 0)
const finish = (g) => g.source.program.compose.find((c) => c.use === 'finish@1').options.body.compose
const graph = structuredClone(b.bundle.graph)
const yarn = structuredClone(a.bundle.graph.definitions.find((d) => d.use === 'denimYarn@1'))
const instance = structuredClone(finish(a.bundle.graph).find((c) => c.use === yarn.use))
yarn.use = instance.use = 'clothDetail@1'
instance.options.as = 'extraYarn'
delete instance.options.streakSeed
delete yarn.inputs.streakSeed
// Drop the long streaks, wear and dye ramp. Keep twill, warp, weft, fibres and flecks.
const omit = new Set([
  'streakFrame',
  'streak',
  'streak01',
  'streakWeight',
  'w03',
  'wearNoise',
  'wear01',
  'wearWeight',
  'dyeSignal',
  'dyeDrive',
  'dye',
  'rough',
])
yarn.body.compose = yarn.body.compose.filter((c) => !omit.has(c.options.as))
yarn.body.compose.find((c) => c.options.as === 'w04').options.left = { ref: 'w02' }
yarn.outputs = { detail: { ref: 'w05' } }
graph.definitions.push(yarn)
const calls = finish(graph)
const dye = calls.find((c) => c.use === 'washedCotton@1')
const mask = (as, port, points) => ({
  use: 'curve@1',
  options: { as, from: { ref: 'stitchGuides', port }, points },
})
const combine = (as, op, left, right) => ({ use: 'combine@1', options: { as, op, left, right } })
// B's seam distances use a 1024-unit fabric frame. Fade into the original dye at both seams.
// The five retained weights sum to 0.80. B scales lint by 39 in washedCotton.
calls.splice(
  calls.indexOf(dye),
  0,
  instance,
  mask('weltGate', 'weltDistance', [
    [-62, 1],
    [-40, 0],
    [24, 0],
    [48, 1],
  ]),
  mask('hemGate', 'hemDistance', [
    [-18, 1],
    [-7, 0],
    [7, 0],
    [18, 1],
  ]),
  combine('clothGate', 'multiply', { ref: 'weltGate' }, { ref: 'hemGate' }),
  combine('centredYarn', 'add', { ref: 'extraYarn', port: 'detail' }, -0.4),
  combine('clothGain', 'multiply', { ref: 'centredYarn' }, +gain / 39),
  combine('protectedYarn', 'multiply', { ref: 'clothGain' }, { ref: 'clothGate' }),
  combine('enhancedLint', 'add', dye.options.lint, { ref: 'protectedYarn' }),
)
dye.options.lint = { ref: 'enhancedLint' }
const host = { functions: materialPrimitives, environment: { 'room@1': '1', 'finish@1': '1' } }
const material = createMaterialGraph({ ...host, source: graph })
const state = material.read()
assert.ok(state.valid, JSON.stringify(state.issues)?.slice(0, 1000))
const doc = { bundle: packMaterialGraph(material.save(), host), render: b.render }
const { steps } = unpack(doc, 0.1)
writeFileSync(dest, JSON.stringify(doc))
console.log({ steps, gain, digest: doc.bundle.digest })
