import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PerspectiveCamera, Vector3 } from 'three'
import {
  cameraAt,
  clipping,
  decodeElevation,
  fps,
  parseWorld,
  surfaceAt,
  terrainMesh,
} from 'everlight-engine/core'
import { camera, terrainRay } from './geometry.mjs'

// The reference pixels belong to the first image of each four-second
// run in examples/studio/tests/reel.mjs. The coordinates in the other frames are derived.
const setups = [
  [
    '03-krossa',
    0,
    '강둑',
    [
      [1280, 580],
      [560, 460],
      [1000, 340],
    ],
  ],
  [
    '03-krossa',
    420,
    '갈라지는 강',
    [
      [1280, 520],
      [640, 400],
      [1040, 340],
    ],
  ],
  [
    '04-stokksnes',
    192,
    '검은 모래 해안',
    [
      [840, 540],
      [1120, 400],
      [1600, 440],
    ],
  ],
  [
    '05-landmannalaugar',
    96,
    '유문암 능선',
    [
      [1400, 660],
      [840, 520],
      [480, 320],
    ],
  ],
]
export const width = 1920,
  height = 800,
  count = 4 * fps
export const hash = (data) => createHash('sha256').update(data).digest('hex')
const distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1])

export async function trackShots() {
  const shots = []
  let prev, world, hit, mesh, sha256
  for (const [id, first, label, pixels] of setups) {
    if (prev !== id) {
      prev = id
      const text = await readFile('examples/studio/worlds/' + id + '.json', 'utf8')
      sha256 = hash(text)
      world = parseWorld(text)
      assert.equal(world.render.resolution, 1)
      const { id: relief } = world.terrain.elevation
      const grid = await decodeElevation(
        relief,
        await readFile('examples/studio/worlds/relief/' + relief + '.r16.gz'),
      )
      mesh = terrainMesh(world, world.render.terrainCells, grid)
      hit = terrainRay(mesh)
    }
    const floor = (p) => Math.max(world.water?.level ?? -Infinity, surfaceAt(mesh, p.x, p.z))
    const base = camera(cameraAt(world.camera, first / fps), width, height)
    const points = pixels.map(([x, y]) => {
      const p = hit(base.eye, base.direction(x, y))
      assert.ok(p && p.y > (world.water?.level ?? -Infinity), label + ' · 지형에 닿지 않은 표식')
      assert.ok(Math.abs(floor(p) - p.y) < 1e-4)
      assert.ok(distance(base.project(p), [x, y]) < 1e-5)
      return p
    })
    const frames = []
    const check = new PerspectiveCamera(40, width / height, clipping.near, clipping.far)
    for (let i = 0; i < count; i++) {
      const { eye, target, fov } = cameraAt(world.camera, (first + i) / fps)
      const c = camera({ eye, target, fov }, width, height)
      check.fov = fov
      check.position.set(...eye)
      check.lookAt(...target)
      check.updateMatrixWorld()
      check.updateProjectionMatrix()
      const pins = points.map((p, k) => {
        const r = hit(c.eye, p.clone().sub(c.eye).normalize())
        assert.ok(r && r.distanceTo(p) < 1e-4, label + ' · 가려진 표식 ' + k + ' #' + (i + first))
        const xy = c.project(p)
        const v = new Vector3().copy(p).project(check)
        assert.ok(v.z >= -1 && v.z <= 1)
        assert.ok(distance(xy, [((1 + v.x) * width) / 2, ((1 - v.y) * height) / 2]) < 1e-5)
        assert.ok(xy[0] > 72 && xy[0] < width - 72 && xy[1] > 64 && xy[1] < height - 64)
        const fixed = base.project(p, c.eye)
        assert.ok(fixed)
        return {
          xy,
          range: c.eye.distanceTo(p),
          shift: distance(fixed, pixels[k]),
          actual: distance(xy, pixels[k]),
        }
      })
      frames.push({
        eye,
        target,
        fov,
        clearance: eye[1] - floor(c.eye),
        travel: base.eye.distanceTo(c.eye),
        pins,
      })
    }
    shots.push({
      id,
      sha256,
      label,
      name: world.name,
      first,
      seed: world.seed,
      points: points.map((p) => p.toArray()),
      frames,
    })
  }
  return { width, height, fps, count, shots }
}
