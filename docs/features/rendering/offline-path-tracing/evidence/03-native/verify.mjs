// Check recorded device receipts. Running this file does not open a GPU.
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'
import { oracle } from '../../../../../../packages/rendering/tools/offline/trace-metrics.mjs'
import { scoreRoom } from '../../../../../../packages/rendering/tools/offline/trace-room-score.mjs'
const root = dirname(fileURLToPath(import.meta.url))
const data = (path) => readFileSync(join(root, path))
const read = (path) => JSON.parse(data(path))
const sizes = read('../../fixtures/02/native.json').views.map((v) => v.size)
const hash = (b) => createHash('sha256').update(b).digest('hex')
const screen = new Map()
for (const file of readdirSync(join(root, 'screen')).filter((n) => n.endsWith('.json'))) {
  const item = read('screen/' + file),
    size = sizes[item.shot - 1]
  const host = file.startsWith('editor-') ? 'editor' : 'scan'
  assert.equal(file, [host, item.api, item.shot, item.variant].join('-') + '.json')
  assert.deepEqual(item.size, size)
  assert.deepEqual(item.errors, [])
  assert(item.renderer && !/swiftshader|llvmpipe|software/i.test(item.renderer))
  assert(item.hostHash && item.workerHash)
  const pixels = size[0] * size[1]
  const [a, b, c, d, e, m, n, o] = item.frames
  assert.deepEqual(
    item.frames.map((r) => r.kind),
    ['restored', 'raw', 'reprint', 'refilter', 'undo', 'moving', 'moving', 'moving'],
  )
  for (const row of item.frames) {
    assert.deepEqual([row.width, row.height], size)
    assert.equal(+row.spp, 1)
    assert.equal(row.api, item.api)
    assert.equal(row.resident, 'true')
    const fresh = row.kind === 'restored' || row.kind === 'moving'
    assert.equal(+row.paths, fresh ? pixels : 0)
    const measured = fresh && item.api === 'webgpu' && item.variant !== 'base'
    const counts = JSON.parse(row.counters)
    assert.equal(+row.readback, measured ? 64 : 0)
    if (measured) {
      assert.equal(counts.length, 16)
      const raster = ['hybrid', 'combined'].includes(item.variant)
      assert.equal(counts[0], raster ? 0 : pixels)
      assert.equal(counts[3], raster ? pixels : 0)
      assert(counts[1] > 0 && counts[2] > 0)
      assert.equal(counts[12], 0)
      for (const [i, mode] of [
        [4, 'direct'],
        [8, 'indirect'],
      ]) {
        const on = [mode, 'both', 'combined'].includes(item.variant)
        assert.equal(counts[i] > 0, on)
        assert(
          counts[i + 3] <= counts[i + 2] && counts[i + 2] <= counts[i + 1] && counts[i + 1] <= counts[i],
        )
        if (row.kind === 'restored') assert.equal(counts[i + 1], 0)
        if (on && +row.history === 3) assert(counts[i + 3] > 0)
      }
    }
  }
  for (const r of [b, c, d, e]) assert.equal(r.film, a.film)
  assert.notEqual(a.sha256, b.sha256)
  assert.equal(a.sha256, c.sha256)
  assert.equal(a.sha256, e.sha256)
  assert.notEqual(a.stabilize, d.stabilize)
  assert.equal(a.stabilize, e.stabilize)
  assert.deepEqual(
    [m, n, o].map((f) => +f.history),
    [1, 2, 3],
  )
  assert.equal(new Set([a, m, n, o].map((f) => f.rendered)).size, 4)
  const png = join(root, 'screen', file.replace('.json', '.png'))
  if (host === 'scan' && item.api === 'webgpu' && item.variant === 'base') assert(existsSync(png))
  if (existsSync(png)) {
    const bytes = readFileSync(png)
    assert.equal(hash(bytes), a.sha256)
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], size)
  }
  screen.set(file, a)
  console.log(file, 'two consecutive waits in ms', n.elapsedMs, o.elapsedMs)
}
for (const api of ['webgpu', 'webgl2'])
  for (const id of [1, 2]) {
    const a = screen.get('scan-' + api + '-' + id + '-base.json')
    assert(a)
    const b = screen.get('editor-' + api + '-' + id + '-base.json')
    assert(b)
    assert.equal(a.rendered, b.rendered)
    assert.equal(a.sha256, b.sha256)
  }
assert(screen.has('scan-webgpu-3-base.json'))
for (const [i, shot] of ['structure', 'desert', 'detail'].entries()) {
  const input = read('stratified/' + shot + '.input.json')
  assert.deepEqual(input.frame.size, sizes[i])
  assert.equal(screen.get('scan-webgpu-' + (i + 1) + '-base.json').rendered, input.frame.viewKey)
}
for (const shot of ['structure', 'desert', 'detail', 'room']) {
  const input = read('stratified/' + shot + '.input.json')
  assert.equal(oracle(shot).length, input.pixels * 9)
}
for (const api of ['webgpu', 'webgl2']) {
  const rows = readdirSync(join(root, 'metrics'))
    .filter((f) => f.startsWith(api + '.room.room.'))
    .sort()
    .flatMap((f) => {
      const report = read('metrics/' + f)
      assert(!report.failure && !report.errors.length)
      assert.equal(report.bundle, read('review/desert.json').bundle)
      return report.results
    })
  const { pass, reference, closedMax } = scoreRoom(rows)
  assert(pass)
  console.log(
    'D06',
    api,
    'median NRMSE',
    reference.nrmse.median,
    'bias',
    reference.bias,
    'closed',
    closedMax,
  )
}
const display = read('display.json')
assert.deepEqual(display.skipped, [])
for (const [label, rows] of [
  ['base', display.pairs],
  ['measured', display.matchedCounters],
]) {
  const expected = new Set(['1-hybrid', '2-direct', '2-indirect', '2-both', '2-edges', '2-combined'])
  if (label === 'base') for (const id of [1, 2]) expected.add(id + '-measured')
  for (const x of rows) {
    assert.equal(x.host, 'scan')
    assert.equal(x.api, 'webgpu')
    assert(expected.delete(x.shot + '-' + x.variant))
    const control = screen.get('scan-webgpu-' + x.shot + '-' + label + '.json')
    const other = screen.get('scan-webgpu-' + x.shot + '-' + x.variant + '.json')
    assert.equal(control.rendered, other.rendered)
    assert.deepEqual([control.sha256, other.sha256], x.sha256)
    assert.equal(x.pixels, control.width * control.height)
    assert.equal(
      Object.values(x.histogram).reduce((a, b) => a + b, 0),
      x.pixels,
    )
    assert.equal(x.pixels - (x.histogram[0] ?? 0), x.changed)
    assert.equal(Math.max(...Object.keys(x.histogram).map(Number)), x.peak)
  }
  assert.equal(expected.size, 0)
}
const offline = readdirSync(join(root, 'offline'))
for (const api of ['webgpu', 'webgl2']) {
  const room = read('offline/' + offline.find((f) => f.startsWith(api + '.room.check.')))
  assert.deepEqual(room.errors, [])
  assert.equal(room.results.length, 1)
  const shot = room.results[0]
  assert.equal(shot.api, api)
  assert.equal(shot.shot, 'room')
  assert.equal(shot.paths, shot.width * shot.height * shot.spp)
  assert(shot.hit > 0 && shot.mean.every(Number.isFinite))
}
assert.equal(offline.filter((f) => f.includes('.partition.')).length, 2)
for (const [idx, name] of ['structure', 'desert'].entries()) {
  const file = offline.find((f) => f.includes('.' + name + '.export.'))
  const first = read('first/' + file).checkpoint
  const { options, checkpoint } = read('offline/' + file)
  assert.deepEqual(options.size, sizes[idx])
  assert.equal(options.start, 184)
  assert.equal(options.spp, 256)
  assert.equal(first.key, checkpoint.key)
  assert.equal(checkpoint.reusedPaths, first.committedPaths)
  assert(checkpoint.committedPaths > first.committedPaths)
  assert(checkpoint.committedPaths <= sizes[idx][0] * sizes[idx][1] * 256)
  console.log(name, checkpoint.committedTiles, '/', checkpoint.totalTiles, 'resumed tiles')
}
for (const file of offline.filter((n) => n.includes('.partition.'))) {
  const { results, errors } = read('offline/' + file)
  assert.deepEqual(errors, [])
  assert.equal(results.length, 4)
  assert.equal(new Set(results.map((x) => JSON.stringify(x.partition))).size, 4)
  for (const x of results) {
    assert.equal(x.paths, x.size[0] * x.size[1])
    assert.equal(x.viewKey, results[0].viewKey)
    assert.equal(x.stats.submissions, x.stats.readbacks)
    assert.equal(x.stats.submissions, Math.ceil(x.stats.dispatches / 4))
    const changed = Object.keys(x.layers).filter((k) => x.layers[k] !== results[0].layers[k])
    assert.deepEqual(x.changed, changed)
    assert.deepEqual(changed, [], 'Partition changed an output layer')
    assert.deepEqual(x.differences, { ids: 0, depthErrors: 0, channels: 0, peakDepth: 0, peakCode: 0 })
    console.log(x.shot, x.partition, x.stats.traceMs, 'ms', changed)
  }
}
for (const [index, shot] of ['structure', 'desert', 'detail'].entries()) {
  const { results, errors, bundle, adapter } = read('production/' + shot + '.json')
  assert.equal(results.length, 1)
  assert.deepEqual(errors, [])
  const film = results[0]
  const first = read('production/' + shot + '-first.json')
  assert.equal(first.bundle, bundle)
  assert.equal(first.adapter, adapter)
  assert.equal(first.checkpoint.key, film.key)
  assert(
    film.checkpoint.reusedPaths >= first.checkpoint.committedPaths &&
      first.checkpoint.committedPaths > 0,
  )
  assert.equal(film.checkpoint.committedPaths, film.paths)
  assert.equal(film.checkpoint.paused, false)
  assert.equal(film.checkpoint.committedTiles, film.checkpoint.totalTiles)
  if (shot !== 'detail')
    assert.notEqual(
      film.key,
      read('first/' + offline.find((f) => f.includes('.' + shot + '.export.'))).checkpoint.key,
    )
  if (shot === 'structure') {
    const resume = read('production/structure-resume.json')
    assert.equal(resume.bundle, bundle)
    assert.equal(resume.checkpoint.key, film.key)
    assert.equal(resume.checkpoint.committedTiles, 136)
    assert(resume.checkpoint.reusedPaths >= first.checkpoint.committedPaths)
    assert(resume.checkpoint.committedPaths <= film.checkpoint.reusedPaths)
  }
  if (shot === 'desert' || shot === 'detail') {
    const second = read(
      shot === 'desert' ? 'production/desert-second.json' : 'production/detail-resume.json',
    ).checkpoint
    assert.equal(second.key, film.key)
    assert.equal(second.reusedPaths, first.checkpoint.committedPaths)
    assert.equal(second.committedPaths, film.checkpoint.reusedPaths)
  }
  assert.equal(film.spp, 256)
  assert.equal(film.shot, shot)
  assert.equal(film.api, 'webgpu')
  assert.equal(film.frame, 184)
  assert.equal(film.time, 184 / 24)
  assert.equal(film.reconstruction.frames, 0)
  assert.equal(film.reconstruction.iterations, 3)
  assert.equal(film.stats.historyLength, 0)
  const review = read('review/' + shot + '.json')
  assert.deepEqual(review.errors, [])
  // The release render was compiled before fixing the 16 SPP display setting.
  // Check both versions against the same sensor, sampling and guide keys.
  const previous = shot === 'detail' ? null : read('before/' + shot + '-review-agx.json')
  if (previous) {
    assert.equal(previous.bundle, bundle)
    assert.equal(previous.results[0].look, 'AgX')
    assert.equal(previous.results[0].spp, 16)
  } else assert.equal(review.bundle, bundle)
  assert.equal(review.bundle, read('review/structure.json').bundle)
  assert.equal(review.bundle, read('review/desert.json').bundle)
  assert.equal(film.look, shot === 'structure' ? 'AgX' : 'amber -4 EV')
  assert.equal(review.adapter, adapter)
  assert.equal(review.results.length, 1)
  const proof = review.results[0]
  for (const k of ['frame', 'time', 'key', 'sourceKey', 'viewKey', 'guideKey', 'look', 'seed', 'hit']) {
    assert.equal(proof[k], film[k], shot + ' differs in ' + k)
  }
  if (previous) {
    for (const k of ['sourceKey', 'viewKey', 'guideKey', 'key', 'paths', 'seed', 'frame', 'mean'])
      assert.deepEqual(previous.results[0][k], proof[k])
    if (shot === 'structure') assert.equal(proof.rgb, previous.results[0].rgb)
    else assert.notEqual(proof.rgb, previous.results[0].rgb)
  }
  assert.deepEqual(proof.reconstruction, film.reconstruction)
  assert.equal(proof.stats.historyLength, 0)
  assert.equal(proof.stats.submissions, Math.ceil(proof.stats.dispatches / 4))
  for (const [folder, spp, record] of [
    ['review', 16, proof],
    ['production', 256, film],
  ]) {
    const { width, height, data: rgba } = PNG.sync.read(data(folder + '/' + shot + '.png'))
    assert.deepEqual([width, height], sizes[index])
    assert.deepEqual([record.width, record.height], sizes[index])
    assert.equal(record.spp, spp)
    assert.equal(record.paths, width * height * spp)
    assert.equal(hash(rgba.filter((_, i) => i % 4 !== 3)), record.rgb)
    console.log(shot, record.frame, record.paths, 'paths,', spp, 'SPP with lossless RGB')
  }
}
for (const name of ['room', 'room-linked', 'white', 'closed', 'structure', 'desert']) {
  const { native, build, refit, passed } = read('metal/' + name + '.json')
  assert(passed && native.released && native.supportsRaytracing)
  assert.deepEqual(
    native.commands.map((x) => x.command),
    ['build', 'closest+visibility.build', 'refit', 'closest+visibility.refit'],
  )
  for (const op of [build, refit]) assert.equal(op.idErrors + op.visibilityErrors + op.distanceErrors, 0)
}
console.log(
  'Verified',
  screen.size,
  'screen receipts, 2 earlier continuations, 3 production frames and 6 Metal runs. Full videos not assessed.',
)
