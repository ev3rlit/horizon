// From the repository root. With a directory argument, collect completed captures.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { summarize } from '../../../../../../packages/rendering/tools/offline/trace-metrics.mjs'
import { scoreRoom } from '../../../../../../packages/rendering/tools/offline/trace-room-score.mjs'
import { loadFrame } from '../../../../../../examples/rendering/spatial-scan/gpu-export.mjs'

const here = dirname(fileURLToPath(import.meta.url)),
  root = process.argv[2]
const read = (f) => JSON.parse(readFileSync(f))
const write = (f, x) => writeFileSync(join(here, f + '.json'), JSON.stringify(x, null, 2) + '\n')
const proof = join(here, 'receipts.json')
if (root) {
  const rooms = new Map()
  const shots = {},
    measures = [],
    source = []
  for (const file of readdirSync(root)
    .filter((f) => /^(webgpu\.|webgl2\.|inspect-).*\.json$/.test(f))
    .sort()) {
    const record = read(join(root, file))
    if (record.failure) throw Error(record.failure)
    assert(!record.errors.length)
    assert(!/swiftshader|software|llvmpipe/i.test(record.adapter ?? record.device))
    const mode = record.options?.mode
    if (mode === 'metrics') {
      source.push({ file, bundle: record.bundle, adapter: record.adapter, chrome: record.chrome })
      measures.push(...record.results.map((r) => r.metrics))
    } else if (mode === 'room') {
      const key = record.options.api
      const group = rooms.get(key) ?? {
        files: [],
        rows: [],
        bundle: record.bundle,
        adapter: record.adapter,
        chrome: record.chrome,
      }
      assert(
        group.bundle === record.bundle &&
          group.adapter === record.adapter &&
          group.chrome === record.chrome,
      )
      group.files.push(file)
      group.rows.push(...record.results)
      rooms.set(key, group)
    } else if (mode === 'flicker') {
      const { results, ...rest } = record
      assert.equal(results.length, 64)
      assert.equal(new Set(results.map((r) => r.key)).size, 64)
      assert(results.every((r, i) => r.frame === i && r.paths === r.width * r.height && r.spp === 1))
      shots[file] = { ...rest, unique: 64 }
    } else if (mode === 'export' && record.results.length) {
      const row = record.results[0]
      const saved = await loadFrame(root, row)
      const name =
        row.shot +
        '-' +
        row.frame +
        (row.width >= 1000 ? '-full' : row.shot === 'structure' && row.width === 320 ? '-320' : '') +
        '.png'
      execFileSync(
        'ffmpeg',
        [
          '-loglevel',
          'error',
          '-y',
          '-f',
          'rawvideo',
          '-pixel_format',
          'rgb24',
          '-video_size',
          row.width + 'x' + row.height,
          '-i',
          'pipe:0',
          '-frames:v',
          '1',
          join(here, name),
        ],
        { input: saved.packet.rgb },
      )
      shots[file] = { ...record, hashes: saved.hashes, name }
    } else shots[file] = record
  }
  for (const [api, { rows, ...origin }] of rooms) {
    shots[api + '.d06'] = { ...origin, score: scoreRoom(rows) }
  }
  const earlier = {}
  for (const group of ['before', 'counter', 'steady', 'slices']) {
    const dir = join(root, group)
    if (!existsSync(dir)) continue
    earlier[group] = readdirSync(dir)
      .sort()
      .map((f) => {
        const r = read(join(dir, f))
        return {
          file: f,
          bundle: r.bundle,
          result: r.flicker ?? r.checkpoint ?? r.failure?.split('\n')[0],
        }
      })
  }
  write('receipts', { shots, earlier })
  write('spatial', { summary: summarize(measures), source, measures })
}
const { summary, measures } = read(join(here, 'spatial.json'))
assert.deepEqual(summarize(measures), summary)
assert(summary.pass)
const { shots } = read(proof)
const all = Object.values(shots)
const select = (mode) => all.filter((r) => r.options?.mode === mode)
assert(select('flicker').length >= 2)
for (const { flicker: r, unique } of select('flicker')) {
  assert(
    r.frames === 64 &&
      unique === 64 &&
      r.base > 0 &&
      r.restored > 0 &&
      r.restored <= 0.7 * r.base &&
      Math.abs(r.drift) <= 0.03,
  )
}
for (const api of ['webgpu', 'webgl2']) {
  const check = select('check').find(
    (r) => r.options.api === api && r.options.shot === 'room' && r.options.spp === 16,
  ).results[0]
  assert(
    check.reused &&
      check.resumed === 0 &&
      check.idDifferences === 0 &&
      check.cpuDifference < 0.01 &&
      check.spatialDifference < 1e-5,
  )
  for (const shot of ['structure', 'desert']) {
    const k = select('contract').find((r) => r.options.api === api && r.options.shot === shot).results[0]
    assert(
      k.cancelled &&
        k.reprintPaths === 0 &&
        k.resumedPaths === k.paths / 2 &&
        !k.stats.uploads &&
        !k.stats.builds,
    )
    assert(k.viewAccepted[3] > 0 && k.viewAccepted[4] === 0)
    const live = select('live').find((r) => r.options.api === api && r.options.shot === shot).results
    assert.deepEqual(
      live.map((x) => x.stats.accepted > 0),
      [false, true, false, true],
    )
  }
}
const rooms = all.filter((r) => r.score)
assert.deepEqual(rooms.map((r) => r.score.api).sort(), ['webgl2', 'webgpu'])
assert(rooms.every((r) => r.score.pass))
assert.equal(
  new Set(all.filter((x) => x.steps && x.api === 'webgpu').map((x) => x.host + '.' + x.shot)).size,
  4,
)
assert.equal(select('shutter').length, 2)
for (const [shot, w, h] of [
  ['desert', 1939, 811],
  ['structure', 320, 480],
]) {
  const row = select('export').find(
    (r) => r.options.shot === shot && r.options.size[0] === w && r.options.size[1] === h,
  )
  const item = row.results[0]
  assert(
    item.frame === 184 &&
      item.checkpoint.reusedPaths > 0 &&
      item.checkpoint.committedPaths === w * h * 256,
  )
}
for (const r of select('shutter')) {
  assert.deepEqual(
    r.results.map((x) => x.shutters.length),
    [2, 4, 2],
  )
  for (const s of r.results)
    assert(
      s.spp === 256 &&
        s.paths === s.shutters.length * 256 * s.width * s.height &&
        s.shutters.reduce((a, b) => a + b.weight, 0) === 1,
    )
}
for (const r of all.filter((x) => x.steps)) {
  const { live, review, raw, edit, reset, back } = r.steps
  assert(
    live.spp === '1' &&
      review.spp === '16' &&
      live.rendered === review.rendered &&
      raw.film === review.film &&
      edit.film !== review.film &&
      reset.film === review.film &&
      back.spp === '1',
  )
}
for (const r of select('export').filter((r) => r.name)) {
  const [m] = r.results
  assert(m.paths === m.width * m.height * 256 && m.spp === 256 && m.time === m.frame / 24)
  const rgb = execFileSync(
    'ffmpeg',
    ['-loglevel', 'error', '-i', join(here, r.name), '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
    { maxBuffer: m.width * m.height * 4 },
  )
  assert.equal(createHash('sha256').update(rgb).digest('hex'), r.hashes.rgb)
}
console.log(
  'Checked',
  measures.length,
  'paired errors,',
  all.length,
  'receipts and all published stills. No complete sequence inferred.',
)
