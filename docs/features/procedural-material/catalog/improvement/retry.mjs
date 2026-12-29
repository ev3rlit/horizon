// Optional single repeat for an incomplete three-run series. Keep every first
// attempt. Never retry a measured failure or pick individual runs by speed.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { hash } from './reference.mjs'
const dir = fileURLToPath(new URL('timing/', import.meta.url))
const keys = ['legacy', 'oak', 'wear', 'pane', 'bottle', 'skin']
const archive = process.argv[2] === '--archive'
const save = join(dir, 'shortfall')
const rows = []
if (archive) {
  assert.ok(!existsSync(save), 'attempts already preserved')
  mkdirSync(save)
}
function read(path) {
  const bytes = readFileSync(path)
  const { env, work, frames, backend, result } = JSON.parse(bytes)
  assert.equal(frames.length, 600)
  const missing = frames.filter((f) => f.missing !== undefined || !Number.isFinite(f.gpu) || f.gpu < 0)
  const reasons = Object.fromEntries(
    [...Map.groupBy(missing, (f) => f.missing ?? 'invalid')].map(([k, v]) => [k, v.length]),
  )
  assert.equal(frames.length - missing.length, result.valid)
  return {
    work,
    backend,
    env: hash(JSON.stringify(env)),
    raw: hash(bytes),
    valid: result.valid,
    reasons,
    p95: result.gpu,
  }
}
const moves = []
for (const backend of ['webgpu', 'webgl2'])
  for (const work of keys) {
    const names = [1, 2, 3].map((rep) => work + '-' + backend + '-' + rep + '.json')
    const base = existsSync(join(save, names[0])) ? save : join(dir, 'after')
    const series = names.map((name) => read(join(base, name)))
    if (series.every((x) => x.valid >= 570)) continue
    assert.ok(series.some((x) => x.valid < 570 && x.p95 === null))
    const entry = { backend, work, first: series, repeat: null }
    if (archive) for (const name of names) moves.push(name)
    else {
      assert.equal(base, save)
      entry.repeat = names.map((name) => read(join(dir, 'after', name)))
      for (const [k, { env }] of entry.repeat.entries()) assert.equal(env, series[k].env)
    }
    rows.push(entry)
  }
if (archive) for (const name of moves) renameSync(join(dir, 'after', name), join(save, name))
else writeFileSync(join(dir, 'repeats.json'), JSON.stringify(rows, null, 2) + '\n')
console.log(
  rows.map((r) => [r.work, r.backend, r.first.map((s) => s.valid), r.repeat?.map((s) => s.valid)]),
)
