import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three/webgpu'
import { readNote } from '../src/continuous/noteSchema'
import { decodeNotes } from '../src/continuous/notebook'
import { captureInk, projectInk } from '../src/continuous/spatialInk'
import { surfaceIndex } from '../src/continuous/surfaces'
import { presentation, projectNote, type ScreenPoint } from '../src/continuous/workspace'

const pose = { x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0, fov: 52 }
const camera = new T.PerspectiveCamera(pose.fov, 16 / 9, 0.075, 90)
camera.position.set(pose.x, pose.y, pose.z)
camera.updateMatrixWorld()
const receipt = presentation('previous-session', 'A', 'A · 플레이', 1)
const frame = receipt.stage()({
  pose,
  frame: 31.5,
  tick: 120,
  revision: 100,
  size: [1280, 720],
  material: 'v1',
  camera: camera.matrixWorld.toArray(),
  projection: camera.projectionMatrix.toArray(),
})!
const comment = {
  id: 'f8',
  author: 'editor',
  kind: 'comment',
  location: 'atrium',
  intent: '난간을 높여 주세요.',
  points: [[0.35, 0.65]],
  color: '#77e7c0',
  frame,
  expires: null,
}
const points: ScreenPoint[] = [
  [0.17, 0.28],
  [0.55, 0.72],
]
const arrow = { ...comment, kind: 'arrow', points, line: points }
const passage = { ...frame, pose: undefined, passage: { wing: 'east', yaw: 32 } }
const anchor = {
  id: 'atrium.stair.6.riser',
  label: '계단 6단 앞면',
  triangle: 2,
  world: [1, 1, 0],
  local: [0, 0.1, 0.5],
}

test('restored comments keep the old view as evidence, never as a live frame receipt', () => {
  const source = structuredClone(comment)
  const restored = readNote(source)!
  assert.deepEqual(restored, comment)
  assert.ok(Object.isFrozen(restored.frame.camera))
  assert.ok(Object.isFrozen(restored.points[0]))
  source.points[0][0] = 0.99
  assert.equal(restored.points[0][0], 0.35)
  assert.equal(receipt.accepts(restored.frame, 100), false)
  assert.equal(readNote({ ...comment, expires: 12 })!.expires, 12)
  assert.equal(projectNote(restored, 'another-user', [], Date.now()), undefined)
})

test('a notebook preserves its keys and skips invalid and expired entries independently', () => {
  const { id: _, ...entry } = comment
  const restored = decodeNotes(
    [
      null,
      { key: 2, note: { ...entry, expires: 10 } },
      { key: 4, note: { ...entry, author: 'other' } },
      { key: 8, note: entry },
      { key: 9, note: { ...entry, points: [] } },
      { key: 11, note: { ...entry, expires: 11 } },
    ],
    10,
  )
  assert.equal(restored.skipped, 3)
  assert.deepEqual(
    restored.notes.map((n) => n.id),
    ['f8', 'f11'],
  )
  assert.equal(projectNote(restored.notes[0], 'editor', [], Number.MAX_SAFE_INTEGER)?.status, 'screen')
  assert.equal(decodeNotes([{ key: 11, note: restored.notes[1] }], 11).notes.length, 0)
})

test('screen strokes, anchored picks, time ranges and performance windows round trip', () => {
  const target = {
    birth: 'e1',
    wing: 'east',
    part: 'right',
    surface: '+Z',
    instance: 'east.right',
    triangle: 8,
    asset: 'facility/frame@1',
    call: 'facility.frame',
    arg: 'east',
    sourceArg: 'common',
    local: [0, 0, 0.4],
  }
  const gate = { ...comment, kind: 'select', location: 'passage', frame: passage, target }
  const stats = { fps: 60, frames: 24, steps: 24, stepMs: 0, frameMs: 16.67 }
  const span = { clock: 'c1', start: 600, end: 660 }
  for (const item of [
    { ...comment, anchor, kind: 'select' },
    { ...arrow, kind: 'performance', stats, span },
    arrow,
    gate,
  ])
    assert.deepEqual(readNote(structuredClone(item)), item)
  assert.equal(readNote({ ...gate, target: { ...target, birth: 'w1' } }), undefined)
  assert.equal(readNote({ ...gate, target: { ...target, instance: 'west.right' } }), undefined)
  assert.equal(readNote({ ...comment, span: { ...span, start: 660 } }), undefined)
  assert.equal(readNote({ ...arrow, stats }), undefined)
})

test('spatial strokes retain projected samples and fixed depth across a structured clone', (t) => {
  const index = surfaceIndex()
  const wall = new T.Mesh(new T.PlaneGeometry(9, 9), new T.MeshBasicMaterial())
  t.after(() => {
    index.clear()
    wall.geometry.dispose()
    wall.material.dispose()
  })
  const free = captureInk(index, camera, 'pen', points)
  assert.deepEqual(readNote({ ...arrow, kind: 'pen', ink: free })?.ink, free)
  wall.position.set(0, 1.7, -4)
  wall.updateMatrixWorld()
  index.register(wall, [{ id: 'atrium.panel', label: '석판' }])
  for (const kind of ['arrow', 'pen', 'ellipse', 'region'] as const) {
    const ink = captureInk(index, camera, kind, points)
    const saved = { ...arrow, kind, ink }
    const restored = readNote(structuredClone(saved))!
    assert.deepEqual(restored, saved)
    assert.ok(Object.isFrozen(restored.ink!.samples[0].world))
    const moved = camera.clone()
    moved.position.x += 1
    moved.updateMatrixWorld()
    assert.deepEqual(projectInk(index, moved, restored.ink!), projectInk(index, moved, ink))
    assert.equal(readNote({ ...saved, ink: { ...ink, samples: ink.samples.slice(1) } }), undefined)
    assert.equal(readNote({ ...saved, location: 'passage', frame: passage }), undefined)
    assert.equal(readNote({ ...saved, kind: 'performance' }), undefined)
  }
})

test('corrupt identities, coordinates, geometry and unexpected data are isolated to one record', () => {
  const invalid = [
    null,
    { ...comment, author: 'other' },
    { ...comment, id: 'f9007199254740992' },
    { ...comment, id: 'f0' },
    { ...comment, secret: true },
    { ...comment, color: 'url(#x)' },
    { ...comment, frame: { ...frame, pose: { ...pose, fov: NaN } } },
    { ...comment, frame: { ...frame, camera: [1] } },
    { ...comment, frame: { ...frame, passage: passage.passage } },
    { ...comment, frame: passage },
    { ...comment, points: [] },
    { ...comment, points: [[0.2, 1.1]] },
    { ...arrow, points: Array(2049).fill([0.5, 0.6]) },
    { ...arrow, line: points.slice(1) },
    { ...comment, kind: 'select', anchor: { ...anchor, id: 'passage.east.left' } },
    { ...comment, kind: 'select', anchor: { ...anchor, local: [1, Infinity, 3] } },
  ]
  assert.deepEqual([...invalid, comment].map(readNote).filter(Boolean), [comment])
})
