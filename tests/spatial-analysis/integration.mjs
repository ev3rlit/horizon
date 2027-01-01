// A30. Only the first process can see the real texture planes. Other processes reopen records only.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { materialFixture } from './material.ts'
import { sampleTerrainGrid, analysisRegion } from 'everlight-engine'
import * as spatial from 'everlight-engine/observation/analysis'

const dir = mkdtempSync('.spatial-check-')
const options = {
  encoding: 'utf8',
  maxBuffer: 8 * 1024 * 1024,
  env: { ...process.env, PH04: join(dir, 'no-textures') },
}
const cli = 'artifacts/cli/dist/everlight.mjs'
const engine = `import * as a from 'everlight-engine/observation/analysis'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
assert.ok(import.meta.resolve('everlight-engine/observation/analysis').endsWith('/dist/core/observation/analysis/index.js'))
`
const call = (args, doc) =>
  JSON.parse(execFileSync(process.execPath, args, { ...options, input: JSON.stringify(doc) }))
const run = (command, doc) => {
  const reply = call([cli, ...command, '--json'], doc)
  assert.ok(reply.ok, JSON.stringify(reply.error))
  return reply.value
}
const store = (name, data) => {
  const path = join(dir, name + '.json')
  writeFileSync(path, JSON.stringify(data))
  return path
}
function channel(source) {
  const {
    shape: [width, height],
    ...context
  } = source.context
  const lock = source.pin()
  try {
    const raw = lock.read([
      [0, 0],
      [width, height],
    ])
    return {
      ...context,
      ...source.channel,
      width,
      height,
      commit: source.stamp.commit,
      values: Array.from(raw.values),
      validity: Array.from(raw.validity),
      weights: raw.weights && Array.from(raw.weights),
    }
  } finally {
    lock.release()
  }
}
function terrain(invert) {
  const area = analysisRegion(0, 0, 10)
  const width = 10,
    height = 10,
    common = { width, height, origin: [-5, -5], axes: ['x', 'z'] }
  const plane = (func) => Array.from(sampleTerrainGrid(func, area, 10).heights)
  return {
    h: { ...common, quantity: 'height', role: 'elevation', unit: 'm', values: plane((x) => x + 5) },
    v: {
      ...common,
      quantity: 'ratio',
      role: 'moisture',
      unit: 'normalized',
      values: plane((x) => (invert ? (x + 5) / 10 : (5 - x) / 10)),
    },
    roi: [
      [0, 0],
      [10, 10],
    ],
  }
}
try {
  const request = call([
    '--input-type=module',
    '-e',
    engine + 'console.log(JSON.stringify(a.request(a.contrast())))',
  ])
  store('request', request)
  const sources = materialFixture().bindings
  const baseline = JSON.parse(
    readFileSync('docs/features/spatial-analysis/contract-results.json'),
  ).results
  const paths = {}
  for (const [name, expected] of Object.entries({
    reference: baseline.reference.tails.delta,
    shift64: baseline.shift64.tails.delta,
    terrain: -0.8,
    inverted: 0.8,
  })) {
    const source = sources[name]
    const bindings = source
      ? { h: channel(source.h), v: channel(source.v), roi: source.roi }
      : terrain(name === 'inverted')
    const archive = run(['analyze', 'spatial', '--request', '-'], { ...request, bindings })
    const feature = spatial.unpack(archive).features.contrast
    assert.equal(feature.state, 'ok')
    assert.equal(feature.unit, 'normalized')
    assert.ok(Math.abs(feature.value - expected) < 1e-7, name + ': ' + feature.value)
    paths[name] = store(name, archive)
  }
  // From here on the child processes get just two archive paths and a comparison rule.
  for (const [reference, candidate] of [
    [paths.reference, paths.shift64],
    [paths.terrain, paths.inverted],
  ]) {
    for (const tolerance of [0, 0.01]) {
      const pair = { reference, candidate, rules: { contrast: { tolerance } } }
      const file = store('comparison', run(['compare', 'spatial', '--request', '-'], pair))
      const rows = run(['get', 'spatial', '--result', file, '--feature', 'contrast', '--evidence'])
      const read = `const [left,right]=JSON.parse(readFileSync(0,'utf8')).map(path=>JSON.parse(readFileSync(path,'utf8')))`
      const api = call(
        [
          '--input-type=module',
          '-e',
          engine +
            read +
            `
 console.log(JSON.stringify(a.rows(a.compare(a.unpack(left),a.unpack(right),{contrast:{tolerance:${tolerance}}}))))`,
        ],
        [reference, candidate],
      )
      const editor = call(
        [
          '--import',
          'tsx',
          '--input-type=module',
          '-e',
          `
 import {compareSpatialRecords as compare} from './packages/editor/src/spatial-projection.ts'
 import assert from 'node:assert/strict'
 import {readFileSync} from 'node:fs'
 ${read}
 assert.throws(()=>compare(left,right,0,()=>false),/authority/)
 console.log(JSON.stringify(compare(left,right,${tolerance},()=>true)))`,
        ],
        [reference, candidate],
      )
      assert.deepEqual(rows, api)
      assert.deepEqual(editor, api)
      const [r] = api.rows
      assert.ok(r.delta > 0 && r.reference < 0 && r.candidate > 0)
      assert.equal(r.excess, Math.max(0, r.delta - tolerance))
      console.log({ domain: r.channel, delta: r.delta, tolerance, excess: r.excess })
    }
  }
  const load = (name) => spatial.unpack(JSON.parse(readFileSync(paths[name])))
  assert.throws(() => spatial.compare(load('reference'), load('terrain')), /incompatible/)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
