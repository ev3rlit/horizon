// Exercise the packaged analyzer with a synthetic elevation grid, without a material catalog.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import * as a from 'everlight-engine/observation/analysis'
const h = a.input('h', { quantity: 'height', unit: 'm' })
const request = a.request(a.structure(h, [1, 4]), ['lines0', 'lines1', 'lag0_4'])
const grid = {
  width: 16,
  height: 16,
  values: Array.from({ length: 256 }, (_, i) => Number(i % 4 > 1)),
  quantity: 'height',
  role: 'elevation',
  unit: 'm',
}
const cli = 'artifacts/cli/dist/everlight.mjs'
const result = JSON.parse(
  execFileSync(process.execPath, [cli, 'analyze', 'spatial', '--request', '-', '--json'], {
    encoding: 'utf8',
    input: JSON.stringify({ ...request, bindings: { h: grid } }),
  }),
)
assert.ok(result.ok, JSON.stringify(result.error))
const descriptor = a.unpack(result.value)
const outputs = Object.fromEntries(Object.entries(descriptor.features).map(([k, f]) => [k, f.value]))
assert.deepEqual(outputs, { lines0: 1, lines1: 0, lag0_4: 1 })
console.log(JSON.stringify({ profile: descriptor.profile, outputs }))
