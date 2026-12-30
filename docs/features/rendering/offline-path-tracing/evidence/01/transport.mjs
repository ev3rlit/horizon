// CPU-only evidence. The scene pack and private reference BVH are test instruments.
import assert from 'node:assert/strict'
import { cameraPlanes, cullInstances, lookAt, validateWorld } from '@everlight/rendering/host'
import { checkJob, outputInputs, render, shutter } from '@everlight/cinematic-production'
import { createScenePack } from '../../../../../../packages/rendering/src/scene/pack.ts'
import { bvh } from '../../../../../../packages/reference/src/bvh.ts'
import { add, cross, dot, scale, sub, unit } from '../../../../../../packages/reference/src/math.ts'

// Camera at the origin along -Z. At z=-4 the right frustum edge is x=4*tan(pi/6).
// A perfect mirror at the central hit turns the ray toward +X, outside this frustum.
const triangles = [
  {
    id: 'mirror',
    at: [0, 0, -4],
    vertices: [
      [-1, -1, 1],
      [1, -1, -1],
      [0, 1, 0],
    ],
  },
  {
    id: 'target',
    at: [6, 0, -4],
    vertices: [
      [0, -1, -1],
      [0, -1, 1],
      [0, 1, 0],
    ],
  },
]
const faces = triangles.map(({ at, vertices }, id) => {
  const [a, b, c] = vertices.map((v) => add(v, at))
  return { id, a, b, c, normal: unit(cross(sub(b, a), sub(c, a))), material: id, light: -1 }
})
const world = {
  id: 'reflection',
  revision: 1,
  lights: [],
  textures: [],
  environment: {},
  meshes: triangles.map(({ id, vertices }, i) => ({
    id,
    positions: Float32Array.from(vertices.flat()),
    indices: Uint32Array.of(0, 1, 2),
    normals: Float32Array.from(vertices.flatMap(() => faces[i].normal)),
  })),
  surfaces: triangles.map(({ id }) => ({ id, program: 'standard' })),
  instances: triangles.map(({ id, at }) => ({ id, mesh: id, surface: id, position: at })),
}
validateWorld(world)
const pack = createScenePack()
pack.sync(world, {}, 0)
const primary = { origin: [0, 0, 0], direction: [0, 0, -1] }
const camera = {
  position: primary.origin,
  rotation: lookAt(primary.origin, primary.direction),
  fov: Math.PI / 3,
  near: 0.1,
}
function visible(camera) {
  const eye = {
    cell: [0, 0, 0],
    origin: camera.position,
    pixelAngle: 0.001,
    historyValid: false,
    delta: 0,
  }
  const cut = cullInstances(
    pack,
    eye,
    {
      planes: cameraPlanes(camera, 1).flat(),
      margin: 0,
      pad: 0,
      minimum_radius: 0,
      flags: 0,
      without: 0,
    },
    null,
  )
  return faces.filter((f) => cut.inside[f.id])
}
const cut = visible(camera)
const all = bvh(faces)
const hit = all.closest(primary)
assert.equal(hit.face.id, 0)
assert.equal(hit.t, 4)
const normal = hit.face.normal
const secondary = {
  origin: add(primary.origin, scale(primary.direction, hit.t)),
  direction: sub(primary.direction, scale(normal, 2 * dot(primary.direction, normal))),
}
const reflected = visible({
  ...camera,
  position: secondary.origin,
  rotation: lookAt(secondary.origin, [6, 0, -4]),
})
const summarize = (list) => {
  const other = bvh(list).closest(secondary, Infinity, 1e-6)
  return {
    candidates: list.map((f) => triangles[f.id].id),
    hit: other ? triangles[other.face.id].id : null,
    distanceM: other?.t ?? null,
  }
}
const reflection = {
  camera,
  hitDistanceM: hit.t,
  secondary,
  cameraOnly: summarize(cut),
  full: summarize(faces),
  secondaryView: summarize(reflected),
}
assert.deepEqual(reflection.cameraOnly.candidates, ['mirror'])
assert.equal(reflection.cameraOnly.hit, null)
assert.equal(reflection.full.hit, 'target')
assert.ok(Math.abs(reflection.full.distanceM - 6) < 1e-10)
assert.equal(reflection.secondaryView.hit, 'target')

// OutputJob: call the existing in-memory averaging helper, never publish a file.
const job = {
  schema: 'cinematic.job.1',
  destination: 'unused',
  source: 'shot',
  scene: 'test',
  view: 'main',
  revision: 'test',
  api: 'probe',
  frameRange: [0, 288],
  width: 1,
  height: 1,
  cuts: [],
  samples: 4,
}
async function expose(frame, options = {}, abortAfterFirst = false) {
  const input = { ...job, ...options }
  const controller = new AbortController()
  const times = [],
    centers = [],
    audio = []
  const result = await render(input, frame, {
    authorize: () => true,
    signal: controller.signal,
    sample(t) {
      times.push(t)
      if (abortAfterFirst) controller.abort()
      return Float32Array.of(times.length, 0.5, 0)
    },
    center(t) {
      centers.push(t)
      return { depth: Float32Array.of(4), ids: Uint32Array.of(11) }
    },
    audio(start, end) {
      audio.push([start, end])
      return new Int16Array(4000)
    },
  })
  if (!result.ok) return { times, centers, audio, error: result.error }
  const { rgb, linear, depth, ids } = result.value
  return {
    times,
    centers,
    audio,
    weights: shutter(frame, input.samples, input.cuts).map((s) => s.weight),
    rgb: [...rgb],
    linear: linear ? [...linear] : null,
    depth: depth?.[0],
    id: ids?.[0],
  }
}
const aux = { auxiliary: true }
const production = {
  plain: await expose(184),
  auxiliary: await expose(184, aux),
  first: await expose(0, aux),
  cut: await expose(184, { ...aux, cuts: [184] }),
  single: await expose(184, { ...aux, samples: 1 }),
  invalid: checkJob({ ...job, samples: 64 }),
  cancelled: await expose(184, aux, true),
}
assert.deepEqual(production.auxiliary.linear, [2.5, 0.5, 0])
assert.deepEqual(production.auxiliary.rgb, [255, 188, 0])
assert.deepEqual(production.plain.rgb, production.auxiliary.rgb)
assert.equal(production.plain.linear, null)
assert.equal(production.auxiliary.centers[0], 184 / 24)
assert.deepEqual(production.auxiliary.audio, [[368000, 370000]])
assert.deepEqual(production.single.times, [184 / 24])
assert.equal(production.first.times.length, 2)
assert.equal(production.cut.times.length, 2)
assert.equal(production.invalid.ok, false)
assert.equal(production.cancelled.times.length, 1)
assert.equal(production.cancelled.audio.length, 0)
assert.ok(production.cancelled.error)
const manifest = {
  source: 's',
  edit: null,
  plan: { phase: 0.64 },
  assets: ['plate-v1'],
  renderer: 'probe',
}
const before = outputInputs(manifest)
const after = outputInputs({ ...manifest, assets: ['plate-v2'] })
production.changedFields = Object.keys(before).filter((k) => before[k] !== after[k])
assert.deepEqual(production.changedFields, ['assets'])
console.log(JSON.stringify({ reflection, production }, null, 2))
