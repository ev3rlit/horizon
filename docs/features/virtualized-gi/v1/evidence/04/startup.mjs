// CPU-only attribution. A recording device emits no real GPU work.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hash } from '../03/collect.mjs'
const [label = 'C5fresh', trace = 'projection-c5.cpuprofile'] = process.argv.slice(2)
const result = { label, plans: {}, trace }
const read = (f) => JSON.parse(readFileSync(f))
for (const id of ['tower-fhd', 'basin-fhd'])
  for (const lang of ['wgsl', 'glsl']) {
    const tests = [1, 2, 3].map((t) =>
      read(join(import.meta.dirname, 'linking', label, id + '-' + lang + '-' + t + '.json')),
    )
    const { source, camera } = tests[0]
    const plans = tests.map((r) => {
      assert.deepEqual([r.source, r.camera], [source, camera])
      assert.deepEqual(
        r.runs.map((row) => row.mode),
        ['direct', 'virtual', 'hybrid', 'virtual', 'direct'],
      )
      const [a, v, b, again] = r.runs
      assert.deepEqual(
        v.programs.map((p) => p.full),
        again.programs.map((p) => p.full),
      )
      assert.deepEqual(
        v.programs.map((p) => p.full),
        tests[0].runs[1].programs.map((p) => p.full),
      )
      return {
        cut: a.projectionMs,
        prepare: a.prepareMs,
        projectV: v.projectionMs,
        prepareV: v.prepareMs,
        prepareB: b.prepareMs,
        returnV: again.prepareMs,
        same: v.samePrintAndBinding,
        programs: v.count,
        objects: v.identities,
      }
    })
    const stats = Object.fromEntries(
      Object.keys(plans[0]).map((k) => [k, plans.map((r) => r[k]).sort((a, b) => a - b)]),
    )
    result.plans[id + '-' + lang] = { source, camera, stats }
    console.log(id, lang, ...Object.values(stats).map((v) => v[1].toFixed(1)))
  }
const profile = readFileSync(join('artifacts/virtualized-gi/04/logs/profiles', trace))
const { nodes, samples } = JSON.parse(profile)
const sum = new Map()
for (const { hitCount: n, callFrame: c } of nodes) {
  if (!n) continue
  const key =
    (c.url.split('/').at(-1).split('?')[0] || 'runtime') + ' ' + (c.functionName || '<anonymous>')
  sum.set(key, (sum.get(key) ?? 0) + n)
}
result.profile = {
  hash: hash(profile),
  total: samples.length,
  self: Object.fromEntries([...sum].sort((a, b) => b[1] - a[1]).slice(0, 40)),
}
console.log(result.profile.total, Object.entries(result.profile.self).slice(0, 6))
writeFileSync(
  join(import.meta.dirname, 'reports', label + '-startup.json'),
  JSON.stringify(result, null, 2) + '\n',
)
