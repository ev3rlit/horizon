import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { decodeElevation, readElevation } from '../src/engine/elevation.ts'
import { point, compileField, elevationPatch, sample } from '../src/engine/field/index.ts'
import { quantity, accelerationRange, sum } from '../src/engine/units/index.ts'
import { compileMotion, verticalBody } from '../src/engine/domains/index.ts'
import { compileGame, frequency, game, ref, restoreGame } from '../src/engine/composition/index.ts'
import { cadence } from '../src/engine/signals/index.ts'
import { declarationWriter, declarationSource } from '../src/engine/authoring.ts'

const out = process.env.OUT ?? 'artifacts/field-survey'
await mkdir(out, { recursive: true })
const take = (r) => {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
let seed = 6234931
function next() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2 ** 32
}
const write = declarationWriter('json')
const reports = []
for (const id of ['jungfrau', 'krossa', 'landmannalaugar', 'namib', 'romsdalen', 'stokksnes']) {
  const bytes = await readFile(join('worlds', 'relief', id + '.r16.gz'))
  const reference = gunzipSync(bytes)
  const side = Math.sqrt(reference.length / 2)
  const decoded = await decodeElevation(id, bytes)
  const mid = (side - 1) / 2
  const report = { id, side, patches: 0, vertices: 0, samples: 0, landings: 0, maxDifference: 0 }
  // The two central patches share a boundary. The outer ones include
  // globally clamped neighbours along opposite map edges.
  for (const [column, row] of [
    [0, 0],
    [side - 65, side - 33],
    [mid - 64, mid - 16],
    [mid, mid - 16],
  ]) {
    const patch = take(elevationPatch(decoded, { column, row, columns: 65, rows: 33 }))
    const text = take(write(patch))
    const field = compileField(take(declarationSource(text, 'json').read()))
    const { space, x, z } = field.lattice
    assert.equal(space.id, id)
    assert.equal(field.bounds.unit, 'm')
    const width = 65,
      height = 33
    const count = width * height
    const xs = new Float64Array(count),
      zs = new Float64Array(count)
    for (let i = 0; i < count; i++) {
      xs[i] = (32000 * (column + (i % width))) / (side - 1) - 16000
      zs[i] = (32000 * (row + Math.floor(i / width))) / (side - 1) - 16000
    }
    const exact = take(field.readMany(space, xs, zs)).values
    for (let i = 0; i < count; i++) {
      const index = (row + Math.floor(i / width)) * side + column + (i % width)
      assert.equal(exact[i], reference.readUInt16LE(2 * index) / 8 - 1024, id + ' vertex ' + index)
    }
    const n = 32768
    const east = Float64Array.from({ length: n }, (_, i) =>
      i % 16 === 0 ? x.min : i % 16 === 1 ? x.max : x.min + next() * (x.max - x.min),
    )
    const south = Float64Array.from({ length: n }, (_, i) =>
      i % 16 === 2 ? z.min : i % 16 === 3 ? z.max : z.min + next() * (z.max - z.min),
    )
    const samples = take(field.readMany(space, east, south))
    for (let i = 0; i < n; i++) {
      const expected = readElevation(decoded, east[i], south[i])
      assert.equal(samples.values[i], expected, id + ' at ' + east[i] + ',' + south[i])
    }
    report.vertices += count
    report.samples += n
    report.patches++
    const here = point(space, east[7], south[7])
    const body = verticalBody('Probe', cadence('physics', frequency(60)), {
      height: sum(sample(patch, here), quantity('m', 2)),
      gravity: quantity('m/s2', 4),
      accepts: accelerationRange(0, 20),
    })
    const motion = compileMotion(take(declarationSource(take(write(body)), 'json').read()))
    const sim = compileGame(game(motion.entity)).create()
    sim.advanceTo(0.5)
    const replay = restoreGame(JSON.parse(JSON.stringify(sim.snapshot())))
    sim.advanceTo(1)
    replay.advanceTo(1)
    assert.deepEqual(replay.snapshot(), sim.snapshot())
    const delta = Math.abs(sim.read(ref('Probe', 'height')) - readElevation(decoded, here.x, here.z))
    assert.ok(delta < 1e-9)
    report.maxDifference = Math.max(report.maxDifference, delta)
    report.landings++
    if (column === mid) {
      await writeFile(join(out, id + '.field.json'), text)
      await writeFile(join(out, id + '.motion.json'), take(write(body)))
    }
    sim.dispose()
    replay.dispose()
  }
  console.log(JSON.stringify(report))
  reports.push(report)
}
await writeFile(join(out, 'report.json'), JSON.stringify(reports, null, 2) + '\n')
