// Optional rebuild audit. Compare two separately captured sets without requiring wall times to match.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
const [a, b] = process.argv.slice(2)
const read = (dir, file) => JSON.parse(readFileSync(join(dir, file + '.json')))
const pin = (a) => createHash('sha256').update(JSON.stringify(a)).digest('hex')
const compare = (first, second, name) => {
  const x = pin(first),
    y = pin(second)
  assert.equal(y, x, name)
  return x
}
const scope = ({ ready, bundle, elapsedMs, ...r }) => {
  // ready is duration from performance.now(), not a state flag. Keep every
  // source, camera time, sample, byte count, buffer hash and device identifier.
  if (ready !== undefined) assert(Number.isFinite(ready) && ready >= 0 && ready <= elapsedMs)
  assert(elapsedMs > 0 && elapsedMs < 90000)
  const clean = structuredClone(r)
  for (const frame of clean.motion?.frames ?? []) {
    assert(frame.elapsedMs >= 0 && frame.elapsedMs <= elapsedMs)
    delete frame.elapsedMs
  }
  return clean
}
const set1 = new Set(),
  set2 = new Set()
const data = {},
  hosts = {}
for (const file of readdirSync(join(a, 'gpu'))
  .sort()
  .filter((f) => /^web(gpu|gl2)\..+\.json$/.test(f))) {
  const id = 'gpu/' + file.slice(0, -5)
  const r = read(a, id),
    s = read(b, id)
  assert(!r.failure && !s.failure)
  set1.add(r.bundle)
  set2.add(s.bundle)
  data[file] = compare(scope(r), scope(s), file)
}
assert.equal(Object.keys(data).length, 40)
assert.equal(set1.size, 1)
assert.equal(set2.size, 1)
function capture(root, name) {
  const r = read(root, name)
  assert(r.passed && r.elapsedMs < 90000)
  let exercises = r.exercises
  if (r.part === 'switch') {
    const extra = read(root, name + '-controls')
    assert(extra.passed && extra.elapsedMs < 90000)
    assert.deepEqual(extra.frames, [r.frames[0]])
    exercises = extra.exercises.concat(exercises)
  }
  return { chrome: r.chrome, device: r.device, frames: r.frames, workers: r.workers, exercises }
}
for (const api of ['webgpu', 'webgl2'])
  for (const host of ['editor', 'scan'])
    for (const i of [1, 2]) {
      const id = 'evidence/' + [host, api, i].join('-')
      hosts[id] = compare(capture(a, id), capture(b, id), id)
    }
console.log(JSON.stringify({ before: [...set1][0], after: [...set2][0], data, hosts }, null, 2))
