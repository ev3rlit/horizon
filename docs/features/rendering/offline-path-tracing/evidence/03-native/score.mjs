// Re-evaluate the two device reports independently. A missing seed cannot pass.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { regions, summarize } from '../../../../../../packages/rendering/tools/offline/trace-metrics.mjs'
import { scoreRoom } from '../../../../../../packages/rendering/tools/offline/trace-room-score.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const folder = process.argv[2] ?? join(here, 'metrics')
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const areas = regions()
const result = {}
for (const api of ['webgpu', 'webgl2']) {
  const room = [],
    pairs = [],
    flicker = []
  const host = new Set(),
    bundles = new Map()
  for (const file of readdirSync(folder)
    .filter((f) => f.startsWith(api + '.') && f.endsWith('.json'))
    .sort()) {
    const capture = read(join(folder, file))
    const {
      options: { mode, shot, size },
      results: rows,
      bundle,
      adapter,
      chrome,
      errors,
      failure,
    } = capture
    assert(!failure && !errors.length && rows.length > 0, file)
    assert.equal(capture.options.api, api)
    assert(adapter && !/software|swiftshader|llvmpipe/i.test(adapter))
    assert.match(bundle, /^[a-f0-9]{64}$/)
    if (bundles.has(mode)) assert.equal(bundle, bundles.get(mode))
    bundles.set(mode, bundle)
    host.add(JSON.stringify({ adapter, chrome }))
    if (mode === 'room') {
      room.push(...rows)
      continue
    }
    const { frame } = read(join(here, 'stratified', shot + '.input.json'))
    assert.deepEqual(size, frame.size)
    for (const row of rows) {
      const area = areas.find((a) => a.name === shot && a.zone === row.zone)
      assert(area)
      assert.deepEqual([row.width, row.height], [area.tile.width, area.tile.height])
      assert.equal(row.paths, row.width * row.height * row.spp)
      assert.equal(row.api, api)
      assert.equal(row.shot, shot)
      assert.equal(row.sourceKey, frame.sourceKey)
      assert.equal(row.time, frame.time)
      if (mode === 'flicker') continue
      assert.equal(mode, 'metrics')
      assert.equal(row.viewKey, frame.viewKey)
      assert.equal(row.stats.historyLength, 0)
      assert.equal(row.reconstruction.iterations, 3)
      const m = row.metrics
      assert.deepEqual([m.name, m.zone, m.seed, m.spp], [shot, row.zone, row.seed, row.spp])
      assert(
        [m.raw, m.restored].every(
          (x) => x.hash && [x.nrmse, x.bias, x.rmse, x.Y].every(Number.isFinite),
        ),
      )
      pairs.push(m)
    }
    if (mode === 'flicker') {
      assert.equal(rows.length, 64)
      assert(rows.every((x, i) => x.frame === i && x.spp === 1))
      assert.equal(new Set(rows.map((r) => r.key)).size, 64)
      assert.equal(new Set(rows.map((r) => r.rgb)).size, 64)
      assert.equal(rows.at(-1).stats.historyLength, 8)
      const f = capture.flicker
      assert.equal(f.frames, 64)
      assert.equal(f.name, shot)
      assert(rows.every((row) => row.zone === f.zone))
      assert(!flicker.some((v) => v.name === shot && v.zone === f.zone))
      assert([f.base, f.restored, f.drift].every(Number.isFinite))
      const checked = ['left', 'bridge'].includes(f.zone)
      assert.equal(
        f.pass,
        !checked ||
          (f.base > 0 && f.restored > 0 && f.restored <= f.base * 0.7 && Math.abs(f.drift) <= 0.03),
      )
      flicker.push(f)
    }
  }
  assert.equal(host.size, 1)
  const spatial = summarize(pairs)
  const { checks, reference, pass, indirect, closedMax } = scoreRoom(room)
  result[api] = {
    ...JSON.parse([...host][0]),
    bundles: Object.fromEntries(bundles),
    room: { checks, reference, pass, indirect, closedMax },
    pairs: pairs.length,
    spatial,
    flicker,
  }
}
console.log(JSON.stringify(result, null, 2))
if (
  !Object.values(result).every(
    (r) =>
      r.room.pass &&
      r.spatial.pass &&
      r.flicker.length === areas.length &&
      r.flicker.every((v) => v.pass),
  )
)
  process.exitCode = 1
