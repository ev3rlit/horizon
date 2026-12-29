// CPU-only diagnostic. Never pool these timings with a running renderer.
// Recompile the exact public source and compare the component costs with full edits.
import assert from 'node:assert/strict'
import { Session } from 'node:inspector/promises'
import { basename } from 'node:path'
import { compileModelProject, openModelProject } from 'everlight-engine/modeling'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { setProjectValues } from '../../../packages/engine/src/modeling/project-source.ts'
import { talusProject } from '../../../examples/procedural-modeling/pickup/authoring.ts'
import { read } from '../../../examples/procedural-modeling/pickup/parameters.ts'
import { now, shot } from './common.mjs'

async function profile(run) {
  const session = new Session()
  session.connect()
  let profile
  try {
    await session.post('Profiler.enable')
    await session.post('Profiler.setSamplingInterval', { interval: 500 })
    await session.post('Profiler.start')
    run()
    profile = (await session.post('Profiler.stop')).profile
  } finally {
    session.disconnect()
  }
  const totals = new Map(),
    files = new Map()
  for (const n of profile.nodes) {
    const f = n.callFrame
    const label = basename(f.url)
    const key = label + ' ' + f.functionName + ' ' + (f.lineNumber + 1)
    totals.set(key, (totals.get(key) ?? 0) + n.hitCount)
    files.set(label, (files.get(label) ?? 0) + n.hitCount)
  }
  const top = (m) => Object.fromEntries([...m].sort((a, b) => b[1] - a[1]).slice(0, 18))
  return { samples: profile.samples.length, self: top(totals), files: top(files) }
}

const times = []
function split(stage) {
  const snapshot = talusProject(stage)
  const a = now()
  const source = read(readModelProjectSync(snapshot))
  const b = now()
  const plan = read(compileModelProject(source))
  const c = now()
  const model = read(plan.evaluate(source.root.values, false))
  const end = now()
  times.push({
    stage,
    read: shot(b - a),
    compile: shot(c - b),
    evaluate: shot(end - c),
    instances: model.artifact.instances.length,
  })
  return { plan, source, model }
}
for (const name of ['chassis', 'cab', 'body', 'finish']) split(name)
const { plan, source, model } = split('body')
const values = []
let previous = model,
  prior = source
for (let bedLength = 2070; bedLength >= 1780; bedLength -= 10) {
  const a = now()
  const next = read(setProjectValues(prior, { bedLength }))
  const b = now()
  assert.notEqual(next.digest, prior.digest)
  const c = now()
  const changed = read(plan.evaluate(next.root.values, false, previous))
  const d = now()
  values.push([b - a, c - b, d - c])
  previous = changed
  prior = next
}
const doc = read(openModelProject(plan, { scope: { id: 'talus', generation: 1 } }))
const result = await profile(() => {
  for (let bedLength = 2070; bedLength >= 1780; bedLength -= 10) {
    read(doc.edit({ bedLength }))
    void doc.read().source.digest
  }
})
doc.dispose()
const mean = values[0].map((_, i) => shot(values.reduce((n, a) => n + a[i], 0) / values.length))
console.log(JSON.stringify({ times, mean, result }, null, 2))
