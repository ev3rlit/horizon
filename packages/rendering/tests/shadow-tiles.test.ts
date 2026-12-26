import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  lightViews,
  placeTiles,
  viewCount,
  viewMatrix,
  viewPlanes,
  type LocalLight,
  type Tile,
} from '../src/features/shadow/atlas'
import {
  createTiles,
  scheduleTiles,
  shareAtlas,
  type TileRequest,
  type Tiles,
  type TileSettings,
} from '../src/features/shadow/tiles'
import { normalize, transform } from '../src/scene/math'
import type { Light, Vec3 } from '../src/scene/types'

const settings: TileSettings = {
  resolution: 1024,
  largest: 512,
  smallest: 64,
  lights: 16,
  updates: 8,
  density: 0.5,
}
/** Equal in every run. */
function random(seed: number) {
  let state = seed
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}
const point = (id: string, position: Vec3, range = 10): LocalLight => ({
  kind: 'point',
  id,
  position,
  color: [1, 1, 1],
  candela: 100,
  range,
})
const spot = (id: string, position: Vec3, outer = 0.5): LocalLight => ({
  kind: 'spot',
  id,
  position,
  direction: [0.3, -1, 0.2],
  color: [1, 1, 1],
  candela: 100,
  range: 10,
  inner: 0.2,
  outer,
})
const everywhere = [[0, 0, 0, 1]]
const request = (frame: number, lights: readonly Light[], more: Partial<TileRequest> = {}) => ({
  frame,
  lights,
  camera: [0, 0, 0] as Vec3,
  frustum: everywhere,
  pixelAngle: 0.001,
  changes: [],
  animated: false,
  ...more,
})
const tilesOf = (state: Tiles): Tile[] =>
  [...state.entries.values()].flatMap(({ faces }) => faces.map(({ tile }) => tile))
function checkTiles(state: Tiles, { resolution }: TileSettings) {
  const tiles = tilesOf(state)
  tiles.forEach((a, i) => {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.size <= resolution && a.y + a.size <= resolution)
    assert.ok(a.x % a.size === 0 && a.y % a.size === 0)
    for (const b of tiles.slice(i + 1))
      assert.ok(
        a.x >= b.x + b.size || b.x >= a.x + a.size || a.y >= b.y + b.size || b.y >= a.y + a.size,
        `${JSON.stringify(a)} ${JSON.stringify(b)}`,
      )
  })
}

test('tiles that fit by area always fit when large ones come first', () => {
  const used: Tile[] = []
  for (const [size, count] of [
    [512, 1],
    [256, 8],
    [128, 12],
    [64, 16],
  ])
    used.push(...placeTiles(1024, used, size, count)!)
  assert.equal(used.length, 37)
  assert.equal(placeTiles(1024, used, 64, 1), null)
})

test('large tiles shrink before a light goes without a shadow', () => {
  const lights = Array.from({ length: 10 }, (_, i) => ({
    light: point(`${i}`, [0, 0, 0]),
    texels: 2000 / (i + 1),
  }))
  const sizes = shareAtlas(lights, settings)
  assert.equal(sizes.length, 10)
  assert.ok(sizes.reduce((sum, size) => sum + 6 * size * size, 0) <= 1024 ** 2)
  assert.ok(sizes.every((size, i) => i === 0 || size <= sizes[i - 1]))
  // 1024 x 1024 holds 256 of the smallest tiles, so 42 lights in all directions.
  const many = Array.from({ length: 60 }, (_, i) => ({ light: point(`${i}`, [0, 0, 0]), texels: 500 }))
  assert.equal(shareAtlas(many, settings).length, 42)
})

test('lights that come, go and move never share a texel, and all get shadows once they rest', () => {
  const next = random(11)
  const state = createTiles()
  let lights: LocalLight[] = []
  let frame = 0
  for (let scene = 0; scene < 60; scene++) {
    const count = Math.floor(next() * 24)
    lights = Array.from({ length: count }, (_, i) => {
      const at: Vec3 = [next() * 60 - 30, next() * 10, next() * 60 - 30]
      const id = `${Math.floor(next() * 3) * 100 + i}`
      return next() < 0.5 ? spot(id, at, 0.2 + next()) : point(id, at, 2 + next() * 20)
    })
    for (let i = 0; i < 40; i++, frame++) {
      scheduleTiles(state, request(frame, lights), settings)
      checkTiles(state, settings)
      assert.ok(state.updates.length <= settings.updates)
    }
    const drawn = [...state.entries.values()].filter(({ faces }) => faces.every((face) => face.light))
    assert.equal(drawn.length, Math.min(count, settings.lights), `scene ${scene}`)
    assert.equal(state.updates.length, 0, 'nothing changes, so nothing is drawn')
  }
})

test('a tile is drawn again only when something in its view changed', () => {
  const state = createTiles()
  const lights = [point('lamp', [0, 5, 0])]
  const step = (frame: number, more: Partial<TileRequest> = {}) => {
    scheduleTiles(state, request(frame, lights, more), settings)
    return state.updates.length
  }
  assert.equal(step(0), 6)
  assert.equal(step(1), 0)
  // x, y, z, radius and whether it stands still.
  assert.equal(step(2, { changes: [0, 1, 0, 0.5, 1] }), 1, 'below the lamp')
  assert.equal(step(3, { changes: [0, 100, 0, 0.5, 1] }), 0, 'out of its range')
  assert.equal(step(4, { changes: [0, 0, 0, Infinity, 1] }), 6)
  assert.equal(step(5, { animated: true }), 6)
  lights[0] = point('lamp', [0.1, 5, 0])
  assert.equal(step(6), 6)
  // Colour and brightness are not in the map.
  lights[0] = { ...lights[0], color: [1, 0, 0], candela: 5 }
  assert.equal(step(7), 0)
})

test('work beyond the budget waits its turn, and nothing waits forever', () => {
  const state = createTiles()
  const lights = Array.from({ length: 6 }, (_, i) => point(`${i}`, [i * 4, 2, -5]))
  const small = { ...settings, updates: 4 }
  for (let frame = 0; frame < 30; frame++) scheduleTiles(state, request(frame, lights), small)
  const oldest = () =>
    Math.min(...[...state.entries.values()].flatMap(({ faces }) => faces.map((face) => face.frame)))
  let worst = 0
  for (let frame = 30; frame < 200; frame++) {
    scheduleTiles(state, request(frame, lights, { animated: true }), small)
    assert.equal(state.updates.length, 4)
    if (frame > 100) worst = Math.max(worst, frame - oldest())
  }
  // 36 tiles at 4 per frame take 9 frames if all are equal; the last light waits longer.
  assert.ok(worst < 40, `${worst}`)
})

test('lights out of sight keep their tiles until others need the room', () => {
  const state = createTiles()
  const behind = [[0, 0, -1, 0]]
  const near = point('near', [0, 0, -20])
  const away = point('away', [0, 0, 20])
  scheduleTiles(state, request(0, [near, away]), { ...settings, updates: 32 })
  scheduleTiles(state, request(1, [near, away], { frustum: behind }), settings)
  assert.ok(state.entries.has('away'))
  const crowd = Array.from({ length: 16 }, (_, i) => point(`${i}`, [i - 8, 0, -20]))
  for (let frame = 2; frame < 30; frame++)
    scheduleTiles(state, request(frame, [away, ...crowd], { frustum: behind }), settings)
  assert.ok(!state.entries.has('away'))
})

test('six views cover every direction, and depth falls from the light', () => {
  const next = random(3)
  const light = point('lamp', [3, 4, 5])
  const views = lightViews(light, 256)
  assert.equal(viewCount(light), 6)
  for (let i = 0; i < 500; i++) {
    const d = normalize([next() - 0.5, next() - 0.5, next() - 0.5])
    const away = 0.1 + next() * 9
    const p = d.map((v, k) => v * away + light.position[k]) as unknown as Vec3
    const seen = views.filter((view) => {
      const [x, y, , w] = transform(viewMatrix(view, light.position, 0.05, [0, 0, 0]), [...p, 1])
      const inside = w > 0 && Math.abs(x) <= w && Math.abs(y) <= w
      const planes = viewPlanes(view, light.position, light.range, [0, 0, 0])
      const kept = planes.every(([a, b, c, e]) => a * p[0] + b * p[1] + c * p[2] + e >= -1e-9)
      assert.equal(inside, kept)
      return inside
    })
    assert.ok(seen.length >= 1)
  }
  const [, , z, w] = transform(viewMatrix(views[0], light.position, 0.05, [0, 0, 0]), [5, 4, 5, 1])
  assert.ok(Math.abs(z / w - 0.05 / 2) < 1e-12)
})
