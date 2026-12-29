import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import * as T from 'three/webgpu'
import { surfaceIndex } from '../src/continuous/surfaces'
import { contourOf, captureInk, projectInk, surfaceProjection } from '../src/continuous/spatialInk'
import { presentation, projectNote, type ScreenPoint } from '../src/continuous/workspace'
import { pinEvidence } from '../src/continuous/input'

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' vs ' + b)
const box: ScreenPoint[] = [
  [0.25, 0.25],
  [0.75, 0.75],
]
function setup(t: TestContext) {
  const index = surfaceIndex()
  const camera = new T.PerspectiveCamera(90, 1, 0.1, 80)
  camera.updateMatrixWorld()
  const plane = (id: string, depth: number, width = 18, x = 0) => {
    const mesh = new T.Mesh(new T.PlaneGeometry(width, 18), new T.MeshBasicMaterial())
    mesh.position.set(x, 0, -depth)
    mesh.updateMatrixWorld()
    index.register(mesh, [{ id, label: id }])
    t.after(() => {
      mesh.geometry.dispose()
      mesh.material.dispose()
    })
    return mesh
  }
  t.after(() => index.clear())
  return { index, camera, plane }
}

test('space ink follows the full outline, with four corners, a closed ellipse, or a curved line', () => {
  const rect = contourOf('region', [...box].reverse())
  for (const x of [0.25, 0.75])
    for (const y of [0.25, 0.75]) assert.ok(rect.some(([u, v]) => x === u && y === v))
  assert.deepEqual(rect[0], rect.at(-1))
  const ellipse = contourOf('ellipse', box)
  assert.deepEqual(ellipse[0], ellipse.at(-1))
  for (const [x, y] of ellipse) near(Math.hypot(x - 0.5, y - 0.5), 0.25)
  const input: ScreenPoint[] = [
    [0.2, 0.3],
    [0.35, 0.2],
    [0.5, 0.3],
  ]
  for (const kind of ['arrow', 'pen'] as const) {
    const path = contourOf(kind, input)
    assert.deepEqual(path[0], input[0])
    assert.deepEqual(path.at(-1), input.at(-1))
    assert.ok(path.some(([, y]) => y < 0.21))
    assert.ok(
      contourOf(
        kind,
        Array.from({ length: 2048 }, (_, i) => input[i % 3]),
      ).length <= 161,
    )
  }
})

test('the same stroke on two surfaces keeps distinct depths and follows each instance independently', (t) => {
  const { index, camera, plane } = setup(t)
  plane('back', 8)
  const front = plane('front', 4, 4, -2)
  const ink = captureInk(index, camera, 'arrow', [
    [0.25, 0.5],
    [0.75, 0.5],
  ])
  const saved = structuredClone(ink)
  const first = ink.samples[0],
    last = ink.samples.at(-1)!
  assert.ok('id' in first && first.id === 'front')
  assert.ok('id' in last && last.id === 'back')
  near(first.world[2], -4)
  near(last.world[2], -8)
  camera.position.x = 1
  camera.updateMatrixWorld()
  const moved = projectInk(index, camera, ink)
  near(moved.points[0]![0], 0.125)
  near(moved.points.at(-1)![0], 0.6875)
  front.position.y = 1
  front.updateMatrixWorld()
  const changed = projectInk(index, camera, ink)
  near(changed.points[0]![1], 0.375)
  near(changed.points.at(-1)![1], 0.5)
  assert.deepEqual(ink, saved)
})

test('walking up to a distant surface keeps a continuous line even at eightfold magnification', (t) => {
  const { index, camera, plane } = setup(t)
  plane('wall', 8)
  const ink = captureInk(index, camera, 'arrow', [
    [0.47, 0.5],
    [0.53, 0.5],
  ])
  camera.position.z = -7
  camera.updateMatrixWorld()
  const close = projectInk(index, camera, ink)
  assert.equal(close.path.match(/M/g)?.length, 1)
  assert.equal(close.head, true)
  near(close.points[0]![0], 0.26)
  near(close.points.at(-1)![0], 0.74)
})

test('a projected circle on an oblique wall is not an axis-aligned SVG ellipse', (t) => {
  const { index, camera, plane } = setup(t)
  const wall = plane('panel', 6)
  const ink = captureInk(index, camera, 'ellipse', box)
  wall.rotation.y = Math.PI / 6
  wall.updateMatrixWorld()
  const projection = surfaceProjection(index, camera)
  const outline = projection.drawing(ink)
  assert.equal(outline.complete, true)
  assert.equal(outline, projection.drawing(ink))
  outline.points.forEach((p, i) => {
    const world = ink.samples[i].world
    const depth = 6 + 0.5 * world[0]
    near(p![0], 0.5 + (Math.cos(Math.PI / 6) * world[0]) / (2 * depth))
    near(p![1], 0.5 - world[1] / (2 * depth))
  })
})

test('a foreground occluder splits the stroke and cannot create a new arrow tip or a filled box', (t) => {
  const { index, camera, plane } = setup(t)
  plane('wall', 6)
  const ink = captureInk(index, camera, 'arrow', [
    [0.3, 0.5],
    [0.7, 0.5],
  ])
  const region = captureInk(index, camera, 'region', box)
  const nearWall = plane('blocker', 3, 0.6)
  const split = projectInk(index, camera, ink)
  assert.equal(split.path.match(/M/g)?.length, 2)
  assert.equal(split.head, true)
  assert.equal(projectInk(index, camera, region).complete, false)
  nearWall.position.x = 1.2
  nearWall.updateMatrixWorld()
  assert.equal(projectInk(index, camera, ink).head, false)
  nearWall.position.x = -1.2
  nearWall.updateMatrixWorld()
  assert.ok(projectInk(index, camera, ink).handle > 0)
  camera.rotation.y = Math.PI
  camera.updateMatrixWorld()
  const hidden = projectInk(index, camera, ink)
  assert.equal(hidden.handle, -1)
  assert.equal(hidden.path, '')
})

test('rays missing geometry use adjacent depth, or a fixed world plane when the whole stroke misses', (t) => {
  const { index, camera, plane } = setup(t)
  const free = captureInk(index, camera, 'pen', box)
  assert.equal(free.freeDepth, 5)
  for (const { world } of free.samples) near(world[2], -5)
  camera.position.x = 1
  camera.updateMatrixWorld()
  near(projectInk(index, camera, free).points[0]![0], 0.15)
  plane('strip', 7, 0.5, 1)
  const mixed = captureInk(index, camera, 'pen', box)
  assert.ok(mixed.samples.some((p) => 'id' in p))
  assert.ok(mixed.samples.some((p) => !('id' in p)))
  for (const { world } of mixed.samples) near(world[2], -7)
  const ortho = new T.OrthographicCamera(-4, 4, 2, -2, 0.1, 80)
  ortho.position.set(0, 0, 20)
  ortho.updateMatrixWorld()
  const gap = captureInk(index, ortho, 'arrow', [
    [0.1, 0.2],
    [0.3, 0.4],
  ])
  assert.equal(gap.freeDepth, 20)
  near(gap.samples[0].world[2], 0)
  near(projectInk(index, ortho, gap).points[0]![0], 0.1)
})

test('evidence stores the stroke without renderer objects and respects expiry and author', (t) => {
  const { index, camera, plane } = setup(t)
  plane('wall', 5)
  const ink = captureInk(index, camera, 'region', box)
  const frame = presentation('owner', 'A', 'play', 1).stage()({
    revision: 100,
    tick: 3,
    frame: 1,
    size: [1280, 720],
    material: 'v1',
    projection: camera.projectionMatrix.toArray(),
    camera: camera.matrixWorld.toArray(),
  })!
  const note = pinEvidence({ id: 'f1', author: 'owner', intent: '영역', ink, frame, expires: 2 })
  assert.notEqual(note.ink, ink)
  assert.ok(Object.isFrozen(note.ink.samples[0].world))
  assert.deepEqual(JSON.parse(JSON.stringify(note)).ink.samples, note.ink.samples)
  assert.equal(projectNote(note, 'owner', [], 1)?.status, 'space')
  assert.equal(projectNote(note, 'owner', [], 2)?.ink, undefined)
  assert.equal(projectNote(note, 'guest', [], 1), undefined)
})
