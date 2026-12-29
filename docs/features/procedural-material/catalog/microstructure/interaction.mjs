// Reuse the real editor latency driver. The three extra cases cover disjoint
// sets of motifs. All samples are taken after the installed defaults are fixed.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { hash, read } from '../improvement/reference.mjs'
import { receipt, linesOf, log, store } from './evidence.mjs'
import { index } from './prior.mjs'

const driver = 'packages/editor/tests/material-latency.mjs'
const script = () => hash(readFileSync(driver))
const scenarios = ['concrete_wall_005', 'brick_wall_11', 'bark_willow_02', 'overgrown_concrete_pavers']
const cases = scenarios.flatMap((id, i) =>
  ['webgpu', 'webgl2'].map((api) => ({
    id,
    api,
    micro: i !== 0,
    name: id + '-' + api,
  })),
)
const labels = ['밝기 잔무늬 강도', '밝기 잔무늬 간격', '법선 요철 깊이', '법선 요철 간격']
const p95 = (values) => values.toSorted((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]
const median = (values) => values.toSorted((a, b) => a - b)[1]
const keys = ['frame', 'first', 'complete']
const same = assert.deepEqual

export function checkRound({ frames, edits, initial, labels: names, summary, firstLoad }, api, micro) {
  assert.ok(Number.isFinite(firstLoad) && firstLoad > 0)
  assert.ok(frames.length === 600 && frames.every((v) => v >= 0 && Number.isFinite(v)))
  same(edits.length, 30)
  if (micro) {
    same(names, labels)
    assert.ok(initial?.length === 4 && initial.every(Number.isFinite))
  }
  let previous = initial,
    last
  for (const [i, r] of edits.entries()) {
    assert.ok(r.first > 0 && r.first <= r.complete && r.complete <= 60000)
    same(r.backend, api)
    if (!micro) continue
    const j = [0, 2, 1, 3][i % 4]
    same(r.index, j)
    assert.ok(r.values?.length === 4 && r.values.every(Number.isFinite))
    assert.ok(Number.isFinite(r.wanted) && r.wanted !== previous[j])
    for (const k of previous.keys())
      assert.ok(Math.abs(r.values[k] - (k === j ? r.wanted : previous[k])) <= 1e-8)
    if (last !== undefined) same(r.beforeRevision, last)
    assert.ok(
      r.afterRevision > r.beforeRevision && [48, 128, 256, 512, 1024, 2048].includes(r.firstSize),
    )
    previous = r.values
    last = r.afterRevision
  }
  same(summary, {
    frame: p95(frames),
    first: p95(edits.map((v) => v.first)),
    complete: p95(edits.map((v) => v.complete)),
  })
  return summary
}
export function summarize(record, { id, api, micro }) {
  same(
    [record.api, record.case],
    [
      api === 'webgpu' ? 'WebGPU' : 'WebGL 2',
      id + '/sphere/1920x1080/' + (micro ? 'microstructure' : 'roughness'),
    ],
  )
  same(record.observations.length, 3)
  const runs = record.observations.map((v) => checkRound(v, api, micro))
  return Object.fromEntries(keys.map((k) => [k, median(runs.map((r) => r[k]))]))
}

const pathFor = (folder, item) => join(folder, 'interaction', item.name + '.json')
async function collect(folder) {
  const { withGpuLock } = await import('../../../../../packages/rendering/tools/gpu-guard.ts')
  const manifest = read(join(folder, 'native/after.json'))
  const subjects = index(manifest.signatures)
  const build = hash(readFileSync('packages/editor/dist/index.html'))
  mkdirSync(join(folder, 'interaction'), { recursive: true })
  await withGpuLock(async () => {
    for (const item of cases) {
      const { id, api, micro, name } = item
      const out = pathFor(folder, item)
      const stamp = { revision: manifest.revision, key: subjects.get(id).key, script: script(), build }
      if (existsSync(out)) {
        const old = read(out)
        same(old.stamp, stamp)
        console.log(name, 'verified', summarize(old.record, item))
        continue
      }
      const env = { ...process.env, PRODUCTION: '1' }
      if (api === 'webgl2') env.GL = '1'
      else delete env.GL
      const at = new Date().toISOString()
      console.log(at, name)
      const result = spawnSync(process.execPath, [driver, ...(micro ? ['--microstructure', id] : [])], {
        encoding: 'utf8',
        env,
      })
      console.log(result.stdout)
      if (result.stderr) console.error(result.stderr)
      if (result.error) throw result.error
      same(result.status, 0)
      const dir = result.stdout.match(/^Artifacts (.+)$/m)[1]
      same(read(join(dir, 'console.json')).errors, [])
      const data = {
        stamp,
        at,
        environment: read(join(dir, 'environment.json')),
        record: read(join(dir, 'latency.json')),
      }
      console.log(name, summarize(data.record, item))
      writeFileSync(out, JSON.stringify(data) + '\n', { flag: 'wx' })
    }
  })
}

export function report(folder, create) {
  const after = receipt('after.json')
  const manifest = index(after.signatures)
  const name = 'interaction.jsonl.gz'
  const rows = folder === 'offline' ? log(name) : cases.map((c) => read(pathFor(folder, c)))
  const build = rows[0].stamp.build
  assert.match(build, /^[0-9a-f]{64}$/)
  same(rows.length, cases.length)
  const results = {}
  for (const [n, entry] of cases.entries()) {
    const { id, api, micro } = entry
    const { stamp, environment, at, record } = rows[n]
    const { key, roles } = manifest.get(id)
    same(stamp, { revision: after.revision, key, script: script(), build })
    const { pages, mode, softwareRequested } = environment
    assert.ok(Number.isFinite(Date.parse(at)))
    same([mode, softwareRequested, pages.length], ['production', false, 1])
    const page = pages[0]
    same(
      [page.width, page.height, page.dpr, page.forcedGL, page.query],
      [1920, 1080, 1, api === 'webgl2', '&sample=material-sphere&material=' + id],
    )
    const current = summarize(record, entry)
    const previous = !micro
      ? summarize(read(new URL('../improvement/sphere-' + api + '.json', import.meta.url)), entry)
      : undefined
    const edits = record.observations.flatMap((o) => o.edits)
    const firstSizes = micro
      ? Object.fromEntries([...Map.groupBy(edits, (r) => r.firstSize)].map(([k, v]) => [k, v.length]))
      : undefined
    results[entry.name] = { roles, previous, current, firstSizes }
  }
  const evidence = store(name, linesOf(rows), create)
  const summary = {
    revision: after.revision,
    build,
    evidence,
    rounds: cases.length * 3,
    edits: cases.length * 90,
    results,
  }
  store('interaction.json', JSON.stringify(summary, null, 2) + '\n', create)
  return summary
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [folder, mode] = process.argv.slice(2)
  assert.ok(folder && (!mode || ['run', 'freeze'].includes(mode)))
  if (mode === 'run') await collect(folder)
  else console.log(JSON.stringify(report(folder, mode === 'freeze'), null, 2))
}
