import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cutFor, readCut, stride, vertex } from '../examples/studio/polar-relay/archive'
import { exposed, survey } from '../examples/studio/polar-relay/cover'
import { pick, retained, type Fixture } from '../examples/studio/polar-relay/layout'
import { lens } from '../examples/studio/polar-relay/scene'
import { sampler } from '../examples/studio/polar-relay/surface'
import { action, passage } from '../examples/studio/polar-relay/walk'
import { layers } from '../src/reference/film'
import { cross, dot, length, sub, unit } from '../src/reference/math'
import { frame } from '../examples/studio/polar-relay/reference/station'
import { baseMeshes } from '../scripts/reference/polar/level/page'
import { production } from '../scripts/reference/polar/level/prepare'
import { traceInputs, traceWinter } from '../scripts/reference/polar/level/trace'

let snapshot: ReturnType<typeof production> | undefined
const level = () => (snapshot ??= production())

test('every refinement is self-contained, bounded and preserves each original surface slot', () => {
  const { source, archive, plan } = level()
  const parts = Object.values(archive.parts)
  const bytes = source.subarray(archive.vertexBytes)
  const raw = new DataView(source.buffer, source.byteOffset, archive.vertexBytes)
  assert.deepEqual(new Set(plan.fixtures.map((f) => f.name)), new Set(Object.keys(archive.parts)))
  let offset = 0,
    count = 0,
    triangles = 0
  const assets = new Set(),
    layers = new Set()
  for (const part of parts) {
    assert.equal(part.start, count)
    assert.ok(part.count < 65536)
    count += part.count
    assets.add(part.asset)
    triangles += part.cuts[0].triangles
    assert.equal(part.cuts[0].error, 0)
    const slot = new Uint8Array(part.count)
    for (let i = 0; i < part.count; i++) {
      const v = vertex(raw, part, i)
      slot[i] = v.material
      layers.add(v.material)
      assert.ok(v.material < archive.materialCount)
      assert.ok(Math.abs(length(v.normal) - 1) < 0.014)
      for (let c = 0; c < 3; c++) assert.ok(Math.abs(v.position[c]) <= part.size[c] / 2)
    }
    for (const [i, cut] of part.cuts.entries()) {
      if (i > 0) {
        assert.ok(cut.error > part.cuts[i - 1].error)
        assert.ok(cut.triangles < part.cuts[i - 1].triangles)
      }
      for (const p of cut.pages) {
        assert.equal(p.offset, offset)
        offset += p.size
      }
      const indices = readCut(bytes, part, i)
      assert.equal(indices.length, cut.triangles * 3)
      const materials = new Set()
      for (let j = 0; j < indices.length; j += 3) {
        const a = slot[indices[j]],
          b = slot[indices[j + 1]],
          c = slot[indices[j + 2]]
        assert.ok(a === b && b === c)
        materials.add(a)
      }
      assert.deepEqual(materials, new Set(slot))
    }
  }
  assert.equal(offset, bytes.byteLength)
  assert.equal(count * stride, archive.vertexBytes)
  assert.equal(triangles, 168179)
  assert.equal(assets.size, 15)
  assert.equal(layers.size, archive.materialCount)
  const bad = Uint8Array.from(bytes)
  bad[11] ^= 1
  assert.throws(() => readCut(bad, parts[0], 0), /cluster page/)
})

test('screen-space refinement is conservative at the camera and hysteretic at a boundary', () => {
  const { archive, plan, station } = level()
  const item = plan.fixtures.find((f) => f.name === 'Generator')!
  const part = archive.parts[item.name]
  const z = part.cuts[1].error * 1000
  assert.equal(cutFor(part, 1, 1000, z, 1), 1)
  assert.equal(cutFor(part, 1, 1000, z, 1, 0), 0)
  assert.equal(cutFor(part, 1, 1000, z, 1, 1), 1)
  assert.equal(cutFor(part, 1, 1000, 0, 1, 2), 0)
  assert.equal(cutFor(part, 1, 1000, 500, 0), 0)
  assert.throws(() => cutFor(part, 1, -1, z, 1))
  const cam = lens(station.scene.data.camera, frame.width, frame.height)
  assert.ok(cam.visible(item))
  assert.equal(cam.visible({ ...item, p: [0, 0, 10] }), false)
  assert.equal(pick(archive, item, item.p, cam.z, cam.focal, 1), 0)
  let triangles = 0,
    full = 0
  for (const f of plan.fixtures)
    if (cam.visible(f)) {
      const { cuts } = archive.parts[f.name]
      triangles += cuts[pick(archive, f, cam.p, cam.z, cam.focal, 0.65)].triangles
      full += cuts[0].triangles
    }
  assert.ok(triangles < full * 0.25)
})

test('fitted hardware clears neighbouring equipment, except for the stair landing joint', () => {
  const { station, plan } = level()
  const { fixtures, replaced } = plan
  assert.equal(replaced.length, new Set(replaced).size)
  assert.ok(replaced.every((i) => station.placements[i]))
  const base = retained(station, plan)
  assert.ok(!base.some((p) => ['Hatch', 'Exchanger', 'Winch'].includes(p.model)))
  const axes = (p: Fixture) => [p.u, p.v, p.w]
  function extent(p: Fixture, n: Fixture['p']) {
    return axes(p).reduce((a, b) => a + Math.abs(dot(b, n)) * 0.5, 0)
  }
  const contacts = []
  for (let i = 0; i < fixtures.length; i++) {
    const a = fixtures[i]
    assert.ok([...a.p, ...a.u, ...a.v, ...a.w, a.wear].every(Number.isFinite))
    assert.ok(Math.abs(dot(a.u, a.w)) < 1e-7)
    assert.ok(Math.abs(dot(a.v, a.w)) < 1e-7 && Math.abs(dot(a.v, a.u)) < 1e-7)
    for (let j = i + 1; j < fixtures.length; j++) {
      const b = fixtures[j]
      const delta = sub(a.p, b.p)
      // Include edge cross products. The feed pipes tilt into the deck.
      const edges = axes(a).flatMap((u) => axes(b).map((v) => cross(u, v)))
      const overlaps = [...axes(a), ...axes(b), ...edges]
        .filter((n) => length(n) > 1e-10)
        .map(unit)
        .every((n) => extent(a, n) + extent(b, n) - Math.abs(dot(delta, n)) > 0.038)
      if (overlaps) contacts.push([a.name, b.name].sort())
    }
  }
  assert.deepEqual(contacts, [['Landing', 'Steps']])
})

test('top-down accumulation distinguishes a sheltered point from the exposed roof above it', () => {
  const { altitude, caps } = level()
  const sample = altitude.indexOf(altitude.reduce((m, v) => Math.max(m, v), 0))
  const x = survey.x + (((sample % survey.size) + 0.5) * survey.width) / survey.size
  const d = survey.d + ((Math.floor(sample / survey.size) + 0.5) * survey.length) / survey.size
  const h = 0.002 * altitude[sample] - 40
  assert.ok(h > 20)
  assert.equal(exposed(altitude, [x, h, -d]), true)
  assert.equal(exposed(altitude, [x, h - 0.2, -d]), false)
  assert.ok(caps.patches > 500)
  assert.equal(new Set(caps.triangles.flat()).size, caps.vertices.length)
})

test('walking stops at drum, rail, service gate and pipework even across long frames', () => {
  const data = level()
  const lane = passage([...baseMeshes(data).instances, ...data.plan.fixtures])
  assert.equal(lane.open(0.73, 14.65), false)
  assert.equal(lane.open(-5.96, 21.65), false)
  assert.ok(lane.move(0.73, 13.5, 0, 3).d < 14.35)
  const straight = lane.move(-1.7, 1.62, 0, 60)
  assert.ok(straight.d >= 46 && straight.d < 46.43)
  const rail = lane.move(-1.7, 2, 9, 4)
  assert.ok(rail.x < 1 && rail.x > 0.8 && Math.abs(rail.d - 6) < 1e-9)
  assert.ok(lane.move(-1, 4, -20, 0).x > -6.9)
  assert.equal(action('KeyW', 'ㅈ'), 'w')
  assert.equal(action('', 'ㄴ'), 's')
  assert.equal(action('ArrowLeft', 'ArrowLeft'), 'a')
  assert.equal(action('KeyD', 'Process'), 'd')
})

test('CPU texture lookup uses wrapped author UVs and filters in linear light', () => {
  const b = Buffer.alloc(2 * 2 * 7)
  for (const [i, v] of [0xf800, 0x07e0, 0x001f, 0xffff].entries()) b.writeUInt16LE(v, 2 * i)
  const rgb = sampler({ size: 2, count: 1, layers: [{ name: 'test', asset: 'test', layer: 0 }] }, b)
  assert.deepEqual(rgb(0, 0.25, 0.25), [1, 0, 0])
  assert.deepEqual(rgb(0, -0.25, 0.25), [0, 1, 0])
  assert.deepEqual(rgb(0, 0.25, 1.75), [0, 0, 1])
  assert.deepEqual(rgb(0, 0.5, 0.5), [0.5, 0.5, 0.5])
  assert.throws(() => sampler({ size: 2, count: 1, layers: [] }, b.subarray(0, 12)))
})

test('full winter index keeps finite diffuse passes and all path counters across tile workers', async () => {
  const data = traceInputs(level(), 'service')
  assert.equal(data.library.fields.layers.length, 10)
  assert.equal(data.library.finishes.layers.length, data.archive.materialCount)
  const options = { width: 53, height: 31, seed: 7, mode: 'path', sampling: 'spatial' } as const
  const a = await traceWinter(data, options, 2, 1),
    b = await traceWinter(data, options, 2, 2)
  assert.equal(a.stats.geometry.collapsed, 0)
  assert.ok(a.stats.geometry.stored * 5 < a.stats.geometry.expanded)
  assert.deepEqual(a.stats.geometry, b.stats.geometry)
  assert.deepEqual(a.stats.rays, b.stats.rays)
  assert.ok(a.stats.rays.bounce > 0 && a.stats.rays.shadow > 0)
  for (const k of layers) assert.deepEqual(a.film.image(k).rgb, b.film.image(k).rgb)
})
