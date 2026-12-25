import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import reference from '../docs/references/polar-relay-r4.json' with { type: 'json' }
import { batches, condenserTexture } from '../scripts/reference/polar/batches'
import { checkRays, equivalent, footprint } from '../scripts/reference/polar/benchmark'
import { develop } from '../scripts/reference/polar/develop'
import { measure } from '../scripts/reference/polar/measure'
import { record, sha256, workerHash } from '../scripts/reference/record'
import { bvh } from '../src/reference/bvh'
import { pinhole } from '../src/reference/camera'
import { decodePfm, Film, sharedFilm } from '../src/reference/film'
import { add, at, type Vec } from '../src/reference/math'
import { aircon, coating, coatingAt, unitScale } from '../examples/studio/polar-relay/reference/aircon'
import { stationIndex } from '../examples/studio/polar-relay/reference/index'
import {
  expand,
  materialId,
  transform,
  type Model,
} from '../examples/studio/polar-relay/reference/instances'
import { Mesh } from '../examples/studio/polar-relay/reference/mesh'
import { capture, faceLabels } from '../examples/studio/polar-relay/reference/primary'
import { frame, polarRelay, stationCamera } from '../examples/studio/polar-relay/reference/station'

const station = polarRelay()
const index = stationIndex(station)

test('Polar Relay preserves calibrated kit scale, placement ranges and the shared geometry budget', () => {
  const budget = footprint(station)
  assert.equal(budget.uniqueMeshes, 8)
  assert.ok(budget.storedTriangles <= 4100)
  assert.ok(budget.triangleSaving >= 0.93 && budget.byteSaving >= 0.82)
  assert.equal(budget.placements, station.placements.length)
  assert.ok(budget.lights >= 60)
  for (const [part, dimensions] of [
    ['Hatch', [1.55, 0.454, 2.49]],
    ['Exchanger', [0.7838, 0.36246, 0.60834]],
    ['Winch', [1.46, 0.92, 0.98]],
    ['Shelter', [18, 8.255, 12.26]],
    ['Receiver', [2, 1.025, 2]],
  ] as const) {
    const { data } = station.library[part]
    dimensions.forEach((target, axis) => {
      const coordinates = data.vertices.map((v) => v[axis])
      assert.ok(Math.abs(Math.max(...coordinates) - Math.min(...coordinates) - target) < 0.001, part)
    })
    assert.ok(budget.instancesByModel[part] >= 2)
  }
  const { labels, names } = faceLabels(station)
  assert.equal(names[0], 'sky')
  assert.ok(labels.every((i) => i > 0 && i < names.length))
  let first = station.scene.faces.length
  assert.equal(station.baseTags.length, first)
  for (const item of station.placements) {
    assert.equal(item.first, first)
    first += station.library[item.model].faces.length
  }
  assert.equal(first, budget.expandedTriangles)
})

test('Fourteen condensers share the same mesh and atlas but sample their own finish', () => {
  const units = station.placements.filter((p) => p.model === 'Exchanger')
  assert.equal(units.length, 14)
  for (const tag of new Set(units.map((p) => p.tag))) {
    const bank = units.filter((p) => p.tag === tag)
    assert.equal(new Set(bank.map((p) => p.wear)).size, bank.length)
  }
  const atlas = station.coating
  assert.ok(atlas)
  assert.equal(atlas, coating())
  assert.ok(atlas.rgba.buffer instanceof SharedArrayBuffer)
  assert.equal(atlas.rgba.byteLength, 1024 * 1024)
  for (const file of ['aircon.json', 'aircon-color.png', 'aircon-surface.png'])
    assert.equal(
      atlas.hashes[file],
      sha256(readFileSync(join('examples/studio/assets/polar-relay', file))),
    )
  const { data, layout } = condenserTexture(atlas)
  assert.deepEqual(layout, {
    width: 256,
    height: 256,
    format: 'RGB565',
    maxLevel: 2,
    uploadBytes: 131072,
    bytes: 172032,
  })
  assert.equal(data.byteLength, layout.uploadBytes)
  assert.notDeepEqual(data.subarray(0, data.length / 2), data.subarray(data.length / 2))
  const faces = station.library.Exchanger.faces
  assert.ok(faces.length <= 650)
  assert.ok(aircon.projections.length <= faces.length)
  for (const { a, b, c, material, id } of faces) {
    const slot = aircon.projections[id]
    assert.equal(!!slot, material === materialId('casing'))
    if (!slot) continue
    for (const p of [a, b, c]) {
      const [u, v] = aircon.views[slot - 1].map(([x, y, z, d]) => x * p[0] + y * p[1] + z * p[2] + d)
      assert.ok(u > 0 && u < 1 && v > 0 && v < 0.5, 'Sample outside the coating tile')
    }
  }
  for (const p of units) {
    assert.ok(p.wear !== undefined && p.wear >= 0 && p.wear <= 255)
    const ray = { origin: transform(p, [0.288, -0.28, 0.51]), direction: p.v }
    const hit = index.closest(ray, 0.7)
    assert.ok(hit?.albedo)
    assert.equal(hit.face.material, materialId('casing'))
    const face = hit.face.id - p.first
    const point = at(ray, hit.t)
    const clean = coatingAt(atlas, { ...p, wear: 0 }, face, point)
    const rust = coatingAt(atlas, { ...p, wear: 255 }, face, point)
    assert.ok(clean && rust && clean[2] > 0.3 && rust[2] < 0.03 && rust[0] > 0.12)
    for (let k = 0; k < 3; k++) {
      const value: number = clean[k] + ((rust[k] - clean[k]) * p.wear) / 255
      assert.ok(Math.abs(value - hit.albedo[k]) < 1e-10)
    }
  }
})

test('Rays hit the physical grille, blade and rear housing through distinct gaps', () => {
  const p = station.placements.filter((p) => p.model === 'Exchanger')[1]
  for (const [x, z, finish, distance] of [
    [-0.245, 0.248, 'guard', 0.16044],
    [-0.243, 0.274, 'impeller', 0.23603],
    [-0.243, 0.264, 'rubber', 0.36887],
  ] as const) {
    const ray = { origin: transform(p, [x, -0.28, z]), direction: p.v }
    const hit = index.closest(ray, 0.7)
    assert.ok(hit && hit.face.id >= p.first && hit.face.id < p.first + aircon.triangles.length)
    assert.equal(hit.face.material, materialId(finish))
    assert.equal(hit.albedo, undefined)
    assert.ok(Math.abs(hit.t - distance) < 1e-4)
    assert.equal(index.occluded(ray, distance - 0.0001), false)
    assert.equal(index.occluded(ray, distance + 0.0001), true)
  }
})

test('WebGL geometry recovers every vertex, axis, origin, finish and label within 120 KiB', () => {
  const { draws, vectors, count } = batches(station)
  const { names, labels } = faceLabels(station)
  function verifyVector(code: number, expected: Vec) {
    const index = code & 4095
    assert.ok(index < count)
    for (let c = 0; c < 3; c++) {
      const sign = code & (8192 << c) ? -1 : 1
      const channel = code & 4096 ? 2 - c : c
      assert.equal(vectors[index * 3 + channel] * sign, Math.fround(expected[c]))
    }
  }
  assert.equal(draws.length, 8)
  let bytes = vectors.byteLength,
    triangles = 0
  for (const { name, stride, vertices, tags, indices, origins, attributes } of draws) {
    bytes +=
      vertices.byteLength +
      tags.byteLength +
      indices.byteLength +
      origins.byteLength +
      attributes.byteLength
    assert.equal(stride, name === 'Exchanger' ? 3 : 1)
    assert.equal(vertices.length, tags.length * stride)
    assert.ok(indices.every((i) => i < tags.length))
    const mesh = name === 'Shell' ? station.scene : station.library[name as Model]
    assert.equal(indices.length, 3 * mesh.faces.length)
    for (const { id, a, b, c, material } of mesh.faces) {
      for (const [k, p] of [a, b, c].entries()) {
        const i = indices[id * 3 + k]
        if (name === 'Exchanger') {
          assert.deepEqual(
            p,
            [0, 1, 2].map((c) => (vertices[3 * i + c] - 32768) / unitScale),
          )
          assert.equal(tags[i] >> 4, aircon.projections[id] ?? 0)
          assert.equal((tags[i] & 15) - 1, material)
        } else {
          verifyVector(vertices[i], p)
          assert.equal(tags[i] >> 8, name === 'Shell' ? labels[id] : 0)
          assert.equal((tags[i] & 255) - 1, material)
        }
      }
    }
    assert.equal(attributes.length / 4, origins.length / 3)
    triangles += (indices.length / 3) * (origins.length / 3)
    if (name === 'Shell') continue
    const parts = station.placements.filter((p) => p.model === name)
    assert.equal(origins.length, parts.length * 3)
    for (const [i, p] of parts.entries()) {
      const attr = attributes.subarray(i * 4, i * 4 + 4)
      assert.equal(names[attr[3] >> 8], p.tag)
      assert.equal(attr[3] & 255, p.wear ?? p.material + 1)
      for (let c = 0; c < 3; c++) assert.equal(origins[i * 3 + c], Math.fround(p.p[c]))
      for (const [j, axis] of [p.u, p.v, p.w].entries()) verifyVector(attr[j], axis)
    }
  }
  assert.equal(triangles, station.triangles)
  assert.ok(bytes <= 120 * 1024)
})

test('The placement transform rejects shear and singular axes and handles an empty station', () => {
  const m = new Mesh()
  assert.throws(() => m.block([0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 0, 1], 'iron'), /orthogonal/)
  assert.throws(() => m.box([0, 0, 0], [1, 0, 1], 'steel'), /non-zero/)
  const empty = stationIndex(m.finish(stationCamera()))
  const ray = { origin: [0, 0, 0], direction: [0, 0, -1] } as const
  assert.equal(empty.closest(ray), null)
  assert.equal(empty.occluded(ray, 10), false)
})

test('Analytic box faces preserve material, non-unit ray distances and open shadow endpoints', () => {
  const m = new Mesh()
  m.box([0, 0, 3], [2, 4, 2], 'zinc')
  const room = m.finish(stationCamera())
  const compact = stationIndex(room),
    flat = bvh(expand(room))
  const ray = { origin: [0, 0, 0], direction: [0, 0, -2] } as const
  assert.equal(compact.closest(ray)?.t, 1)
  assert.equal(compact.closest(ray, 1), null)
  assert.equal(compact.occluded(ray, 1), false)
  assert.equal(compact.occluded(ray, 1.0001), true)
  assert.equal(compact.occluded(ray, 2, 1), false)
  assert.equal(compact.closest(ray, 3, 1)?.t, 2)
  assert.equal(compact.closest({ ...ray, origin: [1.01, 0, 0] }), null)
  assert.equal(compact.closest({ ...ray, origin: [1, 0, 0] })?.t, 1)
  assert.equal(compact.occluded({ ...ray, origin: [1, 3, 0] }, 10), false)
  for (const direction of [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ] as const) {
    for (const origin of [
      [0.4, 0.5, -2.7],
      [-0.26, -0.8, -3.45],
    ] as const) {
      const hit = compact.closest({ origin, direction })
      const ref = flat.closest({ origin, direction })
      assert.ok(hit && ref)
      assert.ok(Math.abs(hit.t - ref.t) < 1e-12)
      assert.equal(hit.face.id, ref.face.id)
      assert.equal(hit.face.material, materialId('zinc'))
      assert.deepEqual(hit.face.normal, ref.face.normal)
    }
  }
})

test('The full 1620 × 929 first-hit mask matches the marked source and rejects a moved lamp or lost rail', () => {
  assert.equal(sha256(readFileSync(join('docs/references', reference.source))), reference.sha256)
  const image = capture(station, index)
  const result = measure(image)
  assert.ok(result.pass && result.briefPass)
  assert.equal(result.points.length, 54)
  assert.ok(result.maxFraction.every((n) => n <= 0.01))
  assert.ok(result.deckIoU > 0.97)
  assert.deepEqual(result.points.find((p) => p.name === 'work-lamp')?.actual, [569, 427])
  assert.throws(() => measure({ ...image, width: frame.width - 1 }), /uncropped/)
  const invalid = image.groups.slice()
  invalid[0] = image.names.length
  assert.throws(() => measure({ ...image, groups: invalid }), /Unknown group at pixel 0/)
  const id = image.names.indexOf('work-lamp')
  const moved = image.groups.slice()
  for (let i = 0; i < image.groups.length; i++) {
    if (image.groups[i] === id) {
      moved[i] = 0
      moved[i + 66] = id
    }
  }
  assert.equal(measure({ ...image, groups: moved }).pass, false)
  assert.throws(
    () => measure({ ...image, names: image.names.map((n) => (n === 'port-rail' ? 'lost' : n)) }),
    /visible|rail/,
  )
  assert.throws(
    () => measure({ ...image, names: image.names.map((n) => (n === 'work-lamp' ? 'lost' : n)) }),
    /Invisible/,
  )
})

test('Shifted camera and off-axis shadow segments agree with separately expanded triangles', () => {
  const camera = stationCamera()
  const step: Vec = [-1.7, 0.32, -2.7]
  const shifted = polarRelay({ ...camera, eye: add(camera.eye, step), target: add(camera.target, step) })
  const flat = bvh(expand(station))
  const size = { width: 271, height: 155 }
  const a = capture(shifted, index, size)
  const b = capture(shifted, flat, size)
  assert.equal(equivalent(a, b).pass, true)
  assert.equal(equivalent(a, capture(station, index, size)).pass, false)
  assert.ok(checkRays(station, index, flat, 5000).pass)
  const cam = pinhole(camera, frame.width, frame.height)
  const lamp = index.closest(cam(569, 427))
  const tower = index.closest(cam(850, 137))
  assert.ok(lamp && tower && lamp.face.light >= 0 && lamp.t < tower.t)
  for (const x of [215, 221]) {
    // Both elbow runs used to occupy the same plane below the exchangers.
    const ray = cam(x, 378)
    assert.equal(index.closest(ray)?.face.material, flat.closest(ray)?.face.material)
  }
})

test('Shared tile rendering preserves all output bytes and counters across partial last tiles', async () => {
  const options = { width: 71, height: 41, seed: 7, mode: 'path', sampling: 'spatial' } as const
  const dir = mkdtempSync(join(tmpdir(), 'everlight-tiles-'))
  try {
    const render = (jobs: number) =>
      record(station.scene, options, [3], 0, join(dir, String(jobs)), station, jobs)
    await assert.rejects(render(0), /workers/)
    await assert.rejects(render(9), /workers/)
    assert.throws(() => new Film(71, 41, sharedFilm(72, 41)), /storage/)
    const single = await render(1),
      tiled = await render(3)
    assert.equal(tiled.rays.camera, 71 * 41 * 3)
    assert.equal(tiled.nonFinite, 0)
    assert.equal(tiled.code.worker, workerHash())
    assert.equal(single.code.worker, undefined)
    assert.deepEqual(tiled.rays, single.rays)
    assert.deepEqual(tiled.files, single.files)
    assert.equal(tiled.sceneHash, single.sceneHash)
    for (const [file, digest] of Object.entries(tiled.files)) {
      assert.equal(sha256(readFileSync(join(dir, '3', file))), digest)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('The path display reads the measured light, rejects mismatched layers and leaves PFMs intact', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-development-'))
  try {
    const stats = await record(
      station.scene,
      { width: 96, height: 55, seed: 7, mode: 'path', sampling: 'spatial' },
      [2],
      0,
      dir,
      station,
    )
    const read = (layer: string) => decodePfm(readFileSync(join(dir, layer + '.pfm')))
    const rgb = develop(station, read)
    assert.deepEqual(develop(station, read).data, rgb.data)
    const dark = develop(station, (key) => read(key === 'radiance' ? 'emission' : key))
    assert.notDeepEqual(dark.data, rgb.data)
    assert.throws(
      () => develop(station, (key) => (key === 'depth' ? { ...read(key), width: 1 } : read(key))),
      /Mismatched depth/,
    )
    for (const invalid of [999, -1.5, 65535, NaN])
      assert.throws(
        () =>
          develop(station, (key) => {
            const image = read(key)
            if (key === 'material') image.rgb[0] = invalid
            return image
          }),
        /Invalid surface at pixel 0/,
      )
    for (const [name, digest] of Object.entries(stats.files))
      assert.equal(sha256(readFileSync(join(dir, name))), digest)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Export scratch storage does not change accumulated passes or sample counts', () => {
  const backing = sharedFilm(1, 1)
  const a = new Film(1, 1, backing)
  const b = new Film(1, 1, backing)
  assert.throws(() => a.audit(), /Unsampled/)
  const sample = { direct: [0.25, 1, 0], indirect: [0.5, 1, 0], emission: [0, 0, 12] } as const
  a.add(0, sample)
  a.add(0, sample)
  const scratch = new Float64Array(3)
  assert.deepEqual(b.audit(), { nonFinite: 0, maxPassError: 0, peak: 12 })
  assert.equal(b.image('radiance', scratch).rgb, scratch)
  b.image('direct', scratch)
  assert.deepEqual([...scratch], sample.direct)
  assert.deepEqual([...a.image().rgb], [0.75, 2, 12])
  assert.equal(a.counts[0], 2)
  assert.throws(() => b.image('indirect', new Float64Array(2)), /size/)
})
