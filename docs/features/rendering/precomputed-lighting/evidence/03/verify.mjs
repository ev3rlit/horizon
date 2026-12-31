// Independently replay the measured API × observation × policy × run matrix.
// --partial accepts a subset of completed sessions. A smoke run never fills a matrix cell.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import * as metrics from '../../../../../../packages/rendering/src/lighting/metrics.ts'

const dir = process.argv[2]
const partial = process.argv[3] === '--partial'
assert(dir && (!process.argv[3] || partial))
const matrix = JSON.parse(
  readFileSync(new URL('../../fixtures/02/observations.json', import.meta.url), 'utf8'),
)
const apis = ['webgpu', 'webgl2'],
  policies = ['A', 'B'],
  runs = [1, 2, 3]
const receipts = new Map(),
  summaries = []
let identity
for (const file of readdirSync(dir).sort()) {
  if (!file.endsWith('.json.gz')) continue
  const r = JSON.parse(gunzipSync(readFileSync(join(dir, file))))
  if (r.schema !== 'lighting.measurement.1' || r.mode !== 'throughput' || r.host !== 'standalone')
    continue
  assert.deepEqual(r.errors, [], file)
  assert(r.adapter && !/SwiftShader|llvmpipe|software/i.test(r.adapter))
  const environment = { build: r.build, adapter: r.adapter, chrome: r.chrome, system: r.system }
  identity ??= environment
  assert.deepEqual(environment, identity, 'Different device or product build, choose another directory')
  const view = matrix.views.find((v) => v.id === r.observation)
  assert(view && apis.includes(r.api) && runs.includes(r.run) && policies.includes(r.policy))
  assert.deepEqual(
    [r.frames, r.data.status, r.data.api, r.data.observation, r.data.size, r.data.frames],
    [720, 'done', r.api, r.observation, view.size, 720],
  )
  assert.deepEqual(
    [r.canvas.active, r.canvas.api, r.canvas.policy],
    [view.size, r.api, r.policy === 'A' ? 'direct' : 'hybrid'],
  )
  const key = [r.api, r.observation, r.policy, r.run].join('/')
  assert(!receipts.has(key), 'Duplicate session ' + key)
  const detail = metrics.measure(r.data, matrix.segments)
  metrics.validatePolicy(r.data.rows, r.policy === 'A' ? 'direct' : 'hybrid')
  for (const [part, segment] of matrix.segments.entries()) {
    const hash = createHash('sha256')
    const side = segment === 'edit' ? 1 : 0
    for (const row of r.data.rows.slice(part * 720, (part + 1) * 720)) {
      assert.equal(row.sourceKey, view.source[side])
      hash.update(JSON.stringify([row.id, row.time, row.sourceKey, row.viewKey]) + '\n')
    }
    assert.equal(hash.digest('hex'), view.motion[side])
  }
  receipts.set(key, detail)
}
function range(values) {
  if (values.some((v) => v == null)) return null
  const [min, median, max] = values.sort((a, b) => a - b)
  return { min, median, max }
}
const missing = []
for (const api of apis)
  for (const { id } of matrix.views)
    for (const policy of policies) {
      const inputs = runs.map((run) => {
        const key = [api, id, policy, run].join('/')
        const detail = receipts.get(key)
        if (!detail) missing.push(key)
        return detail
      })
      if (inputs.some((i) => !i)) continue
      for (const [i, segment] of matrix.segments.entries()) {
        const all = inputs.map((input) => input.segments[i])
        summaries.push({
          api,
          id,
          policy,
          segment,
          fps: range(all.map((d) => d.completed.fps)),
          p95Ms: range(all.map((d) => d.completed.p95)),
          failed: runs.filter((_, i) => all[i].throughput !== 'pass'),
          display: all.map((d) => d.display),
        })
      }
    }
const results = summaries.filter((s) => s.policy === 'B')
const complete = missing.length === 0
console.log(
  JSON.stringify(
    {
      identity,
      sessions: receipts.size,
      missing,
      segments: summaries,
      complete,
      throughput: !complete ? 'incomplete' : results.some((s) => s.failed.length > 0) ? 'fail' : 'pass',
      display: !complete
        ? 'incomplete'
        : results.some((s) => s.display.includes('fail'))
          ? 'fail'
          : results.every((s) => s.display.every((d) => d === 'pass'))
            ? 'pass'
            : 'unknown',
    },
    null,
    2,
  ),
)
if (!partial) assert(complete, 'Incomplete matrix')
