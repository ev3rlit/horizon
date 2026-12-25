import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { verifyFooting } from './field-footing.mjs'
import { decodeElevation, readElevation } from '../packages/engine/src/elevation.ts'
import {
  point,
  compileField,
  elevationPatch,
  sample,
  surface,
  compileSurface,
} from '../packages/engine/src/field/index.ts'
import { quantity, accelerationRange, range, sum } from '../packages/engine/src/units/index.ts'
import { compileMotion, verticalBody, floorAt, withFloor } from '../packages/engine/src/domains/index.ts'
import {
  compileGame,
  frequency,
  game,
  ref,
  restoreGame,
  entity,
  component,
  field as eventField,
  when,
  set,
  cue,
  numberInput,
  emit,
  payload,
  seconds,
  event,
} from '../packages/engine/src/composition/index.ts'
import {
  cadence,
  atTick,
  bind,
  compileSignals,
  expose,
  inlet,
  lookup,
  signal,
  signals,
} from '../packages/engine/src/signals/index.ts'
import { declarationWriter, declarationSource } from '../packages/engine/src/authoring.ts'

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
// Move between clock beats. Every reading must equal the original terrain
// at that tick, including the first reading after restoring the controller.
function follow(patch, lattice, terrain, east, south) {
  const { space, x, z } = lattice
  const clock = cadence('survey', frequency(60))
  const coord = (name, axis) =>
    signal(ref('Position', name), range('m', axis.min, axis.max), 'gps', space.id)
  const u = coord('x', x),
    v = coord('z', z)
  const key = (name, axis) => eventField(name, numberInput(axis.min, axis.max))
  const X = key('x', x),
    Z = key('z', z)
  const source = expose(
    entity(
      'Position',
      component('x', x.min),
      component('z', z.min),
      when(event('locate', X, Z), set('x', payload(X)), set('z', payload(Z))),
    ),
    u,
    v,
  )
  const height = inlet(ref('Gauge', 'height'), range('m', -1024, 8192), clock)
  const receiver = expose(
    entity('Gauge', component('height', 0), when(clock.trigger, emit('reading', ref('height')))),
    height,
  )
  const doc = signals('Survey', game(source, receiver), bind(height, atTick(clock, lookup(patch, u, v))))
  const plan = compileSignals(take(declarationSource(take(write(doc)), 'json').read()))
  const inputs = Array.from({ length: 240 }, (_, i) =>
    cue(seconds((i + 0.5) / 60), 'locate', { x: east[i], z: south[i] }),
  )
  const expected = inputs.map(({ value: { x, z } }) => readElevation(terrain, x, z))
  const readings = []
  const original = plan.game.create({ inputs, onEmit: (event) => readings.push(event.value) })
  original.advanceTo(2)
  assert.deepEqual(readings, expected.slice(0, 120))
  const tail = []
  const copy = restoreGame(JSON.parse(JSON.stringify(original.snapshot())), {
    onEmit: (event) => tail.push(event.value),
  })
  original.advanceTo(4)
  for (const t of [2.000001, 2.01, 2.6, 3.45, 4]) copy.advanceTo(t)
  assert.deepEqual(readings, expected)
  assert.deepEqual(tail, expected.slice(120))
  assert.deepEqual(original.snapshot(), copy.snapshot())
  original.dispose()
  copy.dispose()
  return { doc, inputs, count: expected.length }
}
// Compare the contact step with the independent, unmodified R16 sampler.
// A free fall of two metres under 4 m/s² hits at 1 s with speed 4 m/s.
function checkSurface(field, terrain) {
  const { space, x, z } = field.lattice
  const limits = range('m', field.bounds.min - 1, field.bounds.max + 1)
  let cases = 0,
    worstSpeed = 0
  for (let i = 0; i < 12; i++) {
    const pos = point(space, x.min + (i * (x.max - x.min)) / 11, z.max - (i * (z.max - z.min)) / 11)
    const expected = readElevation(terrain, pos.x, pos.z)
    const floor = take(field.read(pos))
    assert.equal(floor.value, expected)
    for (const rate of [1, 7, 30, 60, 120, 240]) {
      const motion = compileMotion(
        withFloor(
          verticalBody('Crate', cadence('step', frequency(rate)), {
            height: quantity('m', expected + 2),
            gravity: quantity('m/s2', 4),
            accepts: accelerationRange(0, 20),
          }),
          floorAt(floor, limits, 'impact'),
        ),
      )
      const hits = []
      const run = compileGame(game(motion.entity)).create({ onEmit: (event) => hits.push(event) })
      run.advanceTo(0.999999)
      assert.equal(hits.length, 0)
      run.advanceTo(1)
      assert.equal(hits.length, 1)
      assert.equal(hits[0].time, 1)
      assert.equal(hits[0].name, 'impact')
      worstSpeed = Math.max(worstSpeed, Math.abs(hits[0].value - 4))
      assert.ok(worstSpeed < 1e-9)
      assert.equal(run.read(ref('Crate', 'height')), expected)
      assert.equal(run.read(ref('Crate', 'grounded')), 1)
      run.advanceTo(2)
      assert.equal(hits.length, 1)
      assert.equal(run.read(ref('Crate', 'height')), expected)
      assert.equal(run.read(ref('Crate', 'velocity')), 0)
      run.dispose()
      cases++
    }
  }
  return { cases, worstSpeed }
}
// Independent terrain reference. Cross the south and east chords through
// the original R16 elevation sampler. At edges one chord can be shorter.
function verifyNormals(report, patch, terrain, u, v, expected, radius) {
  const support = compileSurface(surface(patch, quantity('m', radius)))
  const { space, x, z } = support.lattice
  const block = take(support.readMany(space, u, v))
  const normals = block.normals
  for (let i = 0; i < u.length; i++) {
    const left = Math.max(x.min, u[i] - radius),
      right = Math.min(x.max, u[i] + radius)
    const near = Math.max(z.min, v[i] - radius),
      far = Math.min(z.max, v[i] + radius)
    const up = readElevation(terrain, u[i], far) - readElevation(terrain, u[i], near)
    const across = readElevation(terrain, right, v[i]) - readElevation(terrain, left, v[i])
    const nx = -across * (far - near),
      ny = (far - near) * (right - left),
      nz = -(right - left) * up
    const len = Math.hypot(nx, ny, nz)
    assert.equal(block.heights[i], expected[i])
    const diff = Math.hypot(
      nx / len - normals[3 * i],
      ny / len - normals[3 * i + 1],
      nz / len - normals[3 * i + 2],
    )
    assert.ok(diff < 1e-13)
    report.normalError = Math.max(diff, report.normalError)
    report.normals++
  }
  return support.ir
}
const reports = []
for (const id of ['jungfrau', 'krossa', 'landmannalaugar', 'namib', 'romsdalen', 'stokksnes']) {
  const bytes = await readFile(join('examples/studio/worlds/relief', id + '.r16.gz'))
  const reference = gunzipSync(bytes)
  const side = Math.sqrt(reference.length / 2)
  const decoded = await decodeElevation(id, bytes)
  const mid = (side - 1) / 2
  const report = {
    id,
    side,
    patches: 0,
    vertices: 0,
    samples: 0,
    moving: 0,
    landings: 0,
    maxDifference: 0,
    normals: 0,
    normalError: 0,
  }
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
    const support = verifyNormals(report, patch, decoded, east, south, samples.values, 36)
    verifyNormals(
      report,
      patch,
      decoded,
      east.subarray(0, 2048),
      south.subarray(0, 2048),
      samples.values,
      0.1,
    )
    const walker = verifyFooting(report, patch, field.lattice, decoded)
    report.vertices += count
    report.samples += n
    report.patches++
    const track = follow(patch, field.lattice, decoded, east, south)
    report.moving += track.count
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
      report.contact = checkSurface(field, decoded)
      const constrained = withFloor(
        body,
        floorAt(sample(patch, here), range('m', field.bounds.min - 1, field.bounds.max + 1), 'impact'),
      )
      await writeFile(join(out, id + '.surface.json'), take(write(constrained)))
      await writeFile(join(out, id + '.walker.rig.json'), take(write(walker)))
      await writeFile(join(out, id + '.terrain.surface.json'), take(write(support)))
      await writeFile(join(out, id + '.field.json'), text)
      await writeFile(join(out, id + '.motion.json'), take(write(body)))
      await writeFile(join(out, id + '.signals.json'), take(write(track.doc)))
      await writeFile(join(out, id + '.replay.json'), take(write(track.inputs)))
    }
    sim.dispose()
    replay.dispose()
  }
  assert.equal(report.feet.reached + report.feet.clamped, report.patches * 502)
  assert.ok(report.feet.support > 0 && report.feet.swing > 0)
  console.log(JSON.stringify(report))
  reports.push(report)
}
await writeFile(join(out, 'report.json'), JSON.stringify(reports, null, 2) + '\n')
