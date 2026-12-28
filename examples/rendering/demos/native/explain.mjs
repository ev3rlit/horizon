// Read-only replay of the diagnostic. Never combine these additional readbacks with timing samples.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { differencePoints } from './points.mjs'

const [paired, replay] = process.argv.slice(2)
const read = (dir, file) => readFileSync(join(dir, file))
const json = (dir, file) => JSON.parse(read(dir, file))
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const ledger = (dir) =>
  new Map(
    read(dir, 'ledger.ndjson')
      .toString()
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s))
      .filter((r) => r.status === 'done')
      .map((r) => [r.tag, r]),
  )
const original = ledger(paired)
const diagnostic = ledger(replay)
const reservation = json(replay, 'reservation.json')
assert.equal(reservation.diagnostic, true)
assert.deepEqual(reservation.cells, differencePoints(paired))
assert.equal(diagnostic.size, reservation.cells.length)
assert.deepEqual(json(paired, 'environment.json'), json(replay, 'environment.json'))
const sequence = ({ rows }) =>
  rows.map(({ n, time, eye, target, fov, iso, render, output, canvas }) => [
    n,
    time,
    eye,
    target,
    fov,
    iso,
    render,
    output,
    canvas,
  ])
const rows = {}
const before = new Map()
for (const { height, width, version, points } of reservation.cells) {
  const name = 'webgpu-D01-' + height
  const id = name + '-' + version
  function load(dir, record) {
    const input = read(dir, id + '.json.gz'),
      screen = read(dir, id + '.png')
    assert.equal(hash(screen), record.png)
    assert.equal(hash(input), record.raw)
    const raw = JSON.parse(gunzipSync(input))
    const image = PNG.sync.read(screen)
    assert.deepEqual([image.width, image.height], [width, height])
    return {
      raw,
      rgb: ([x, y]) => Array.from(image.data.subarray(4 * (y * width + x), 4 * (y * width + x) + 3)),
    }
  }
  const run = load(paired, original.get(id)),
    diag = load(replay, diagnostic.get(id))
  assert.deepEqual(sequence(run.raw), sequence(diag.raw))
  const { samples, frame, size } = diag.raw.pixelTrace
  assert.equal(frame, diag.raw.rows.length - 1)
  assert.deepEqual(size, [width, height])
  assert.deepEqual(
    samples.map((s) => s.point),
    points,
  )
  const row = (rows[name] ??= { points: points.length, reproduction: {}, channels: {} })
  let reproduced = 0
  for (const { point, channels } of samples) {
    const rgb = channels['display.color'].slice(0, 3).map((v) => Math.round(v * 255))
    assert.deepEqual(rgb, diag.rgb(point))
    if (rgb.every((v, i) => v === run.rgb(point)[i])) reproduced++
  }
  row.reproduction[version] = {
    samePNG: original.get(id).png === diagnostic.get(id).png,
    matchingPixels: reproduced,
  }
  if (version === 'before') {
    before.set(name, diag.raw)
    continue
  }
  const prior = before.get(name)
  assert.deepEqual(sequence(prior), sequence(diag.raw))
  const ref = prior.pixelTrace.samples
  for (const channel of Object.keys(ref[0].channels)) {
    const deltas = samples.map((s, i) => {
      const first = ref[i].channels[channel],
        last = s.channels[channel]
      assert.equal(first.length, last.length)
      assert.ok([...first, ...last].every(Number.isFinite))
      return Math.max(...first.map((v, j) => Math.abs(v - last[j])))
    })
    row.channels[channel] = { different: deltas.filter((v) => v > 0).length, max: Math.max(...deltas) }
  }
  row.candidates = samples.filter((s) => s.virtual?.kind === 'candidate').length
  row.changedCandidates = samples.filter(
    (s, i) => JSON.stringify(s.virtual) !== JSON.stringify(ref[i].virtual),
  ).length
  row.pixels = samples.map((s, i) => ({
    point: s.point,
    tile: s.tile,
    before: ref[i].channels['display.color'].slice(0, 3).map((x) => Math.round(x * 255)),
    after: s.channels['display.color'].slice(0, 3).map((x) => Math.round(x * 255)),
  }))
  before.delete(name)
}
assert.equal(before.size, 0)
console.log(
  JSON.stringify(
    { paired: json(paired, 'reservation.json').source, diagnostic: reservation.source, rows },
    null,
    2,
  ),
)
