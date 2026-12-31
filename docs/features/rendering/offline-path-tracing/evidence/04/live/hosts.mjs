// Check the actual scan / editor hosts in addition to the instrumented playback.
// Both are built from the worktree without the historical A/B dependency pin.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'
import { audit } from './layers.mjs'
import { digest } from '../../../../../../../packages/rendering/tools/offline/metrics.mjs'
import { liveProgram } from '../../../../../../../packages/rendering/tools/offline/native-live-source.mjs'
import {
  distribution,
  readTrials,
  sameWindows,
  timing,
  verifyTrial,
} from '../../../../../../../packages/rendering/tools/offline/native-live-score.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const archive = (name) => join(root, name + '.json.gz')
const open = (name) => JSON.parse(gunzipSync(readFileSync(archive(name))))
const views = read(join(root, '../../../fixtures/02/native.json')).views
const [action, dir, label] = process.argv.slice(2)
const name = 'current'
const fresh = action === '--pack' || action === '--compare'
const data = fresh ? { label, hosts: {}, layers: {} } : open(name)
const accepted = read(join(root, '../usage.json')).candidates.filter((c) => c.status === 'accepted')
assert.equal(data.label, accepted.at(-1)?.id ?? 'A')
let hashes = 0,
  moving = 0,
  bytes = 0
for (const api of ['webgpu', 'webgl2']) {
  for (const shot of ['1', '2', '3']) {
    for (const mode of ['probe', 'audit']) {
      const key = [mode, 'base', api, shot, 0, 'json'].join('.')
      if (fresh) data.layers[key] = read(join(dir, key))
    }
    for (const host of ['scan', 'editor']) {
      if (shot === '3' && (api !== 'webgpu' || host !== 'scan')) continue
      const stem = [host, api, shot, 'base'].join('-')
      const before = read(join(root, '../../03-native/screen', stem + '.json'))
      if (fresh) data.hosts[stem] = read(join(dir, stem + '.json'))
      const r = data.hosts[stem]
      const [w, h] = views[Number(shot) - 1].size
      assert.deepEqual([r.api, r.shot, r.size, r.variant, r.errors], [api, shot, [w, h], 'base', []])
      assert.equal(r.chrome, before.chrome)
      assert.equal(r.renderer, before.renderer)
      assert(!/SwiftShader|llvmpipe|software/i.test(r.renderer))
      assert.match(r.hostHash, /^[a-f0-9]{64}$/)
      assert.match(r.workerHash, /^[a-f0-9]{64}$/)
      assert.deepEqual(
        r.frames.map((f) => f.kind),
        ['restored', 'raw', 'reprint', 'refilter', 'undo', 'moving', 'moving', 'moving'],
      )
      if (fresh) assert.equal(digest(readFileSync(join(dir, stem + '.png'))), r.frames[0].sha256)
      for (const [i, f] of r.frames.entries()) {
        assert.deepEqual(
          [f.api, f.width, f.height, f.resident, +f.spp, +f.readback],
          [api, w, h, 'true', 1, 0],
        )
        assert.equal(+f.paths, i === 0 || f.kind === 'moving' ? w * h : 0)
        assert(+f.bytes >= 0 && +f.bytes <= 3 * 1024 ** 3)
        bytes = Math.max(bytes, +f.bytes)
        if (f.kind === 'moving') {
          assert(+f.history >= i - 4 && +f.history <= 8)
          assert.notEqual(f.rendered, r.frames[i - 1].rendered)
          moving++
        } else {
          assert.equal(f.film, before.frames[i].film, stem + ' film')
          assert.equal(f.sha256, before.frames[i].sha256, stem + ' ' + f.kind)
          hashes++
        }
      }
    }
  }
}
const result = audit(data.layers, open('A.layers'))
assert.deepEqual(result.changes, [])
// A final check of moving WebGPU on the current worktree. Keep it separate
// from the 7 x 40 historical comparisons and their pinned source dependencies.
const playback = (rows) => rows.filter((r) => r.api === 'webgpu' && r.mode === 'moving')
if (fresh) data.replay = playback(readTrials(dir))
const compared = playback(open(data.label))
assert.equal(data.replay.length, 8)
for (const index of [0, 1]) {
  const rows = data.replay
    .filter((r) => r.index === index)
    .sort((a, b) => a.started.localeCompare(b.started))
  assert.deepEqual(
    rows.map((r) => r.run),
    [0, 1, 2, 3],
  )
  const key = 'probe.base.webgpu.' + (index + 1) + '.0.json'
  for (const row of rows) {
    verifyTrial(row)
    assert.equal(row.bundle, data.layers[key].bundle)
    const paired = compared.find((r) => r.run === row.run && r.index === index)
    sameWindows(paired, row)
    if (paired.frames.length === row.frames.length) assert.equal(row.image.sha256, paired.image.sha256)
  }
  const runs = rows.slice(1)
  const count = Math.min(...runs.map((r) => r.frames.length))
  const scores = runs.map((r) => timing(r.frames.slice(0, count)))
  const metric = (field) => distribution(scores.map((r) => r[field])).median.toFixed(2)
  console.log(
    'Current WebGPU',
    views[index].scene,
    runs.map((r) => r.frames.length),
    'shared',
    count,
    'fps',
    metric('fps'),
    'latency',
    metric('latencyP95'),
    'interval',
    metric('intervalP95'),
  )
}
for (const mode of ['probe', 'audit']) {
  const programs = new Set(
    Object.values(data.layers)
      .filter((r) => r.mode === mode)
      .map((r) => r.bundle),
  )
  assert.equal(programs.size, 1)
  if (fresh)
    assert.equal(
      digest(readFileSync(join(dir, mode === 'probe' ? 'bundle.js' : 'audit.js'))),
      [...programs][0],
    )
  if (action === '--build')
    assert.deepEqual(programs, new Set([digest(await liveProgram(mode === 'audit'))]))
}
console.log(
  data.label,
  Object.keys(data.hosts).length,
  'host runs',
  hashes,
  'matching PNGs',
  moving,
  'moving observations',
  bytes,
  'peak bytes',
  result,
)
if (action === '--pack')
  writeFileSync(archive(name), gzipSync(JSON.stringify(data), { level: 9 }), { flag: 'wx' })
