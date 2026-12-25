import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Vector3 } from 'three'
import { Editor } from '../src/model/editor'
import { defineWorkspace } from '../src/model/workspace'
import { defineWorld, type Vec3, type Pose } from '../../../src/engine/world'
import { generate } from '../../../src/engine/architecture'
import { axisTravel, projectHandles, guideBoxes } from '../src/host/handles'
import initial from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }

const setup = () => new Editor(defineWorkspace(initial), defineWorld(source), async () => {})
test('position edit records the initial document, structure and axis. Inactive tabs cannot drop a draft', async () => {
  const editor = setup()
  assert.ok(editor.beginMotion('following').ok)
  const draft = editor.motions.get('following')!
  assert.equal(draft.id, 'west-guard')
  assert.equal(draft.property, 'base')
  assert.deepEqual(draft.start, [-95, 0, -2170])
  editor.moveAxis('following', 0, '240.5')
  editor.moveAxis('following', 1, '-3.25')
  editor.select('scene', 'east-guard')
  assert.ok(editor.tab({ kind: 'new', at: 'canvas-1' }).ok)
  assert.ok(!editor.tab({ kind: 'close', id: 'canvas-1' }).ok)
  assert.equal(editor.error?.code, 'draft.pending')
  assert.ok((await editor.commitMotion('following')).ok)
  const expected = structuredClone(source)
  const west = expected.architecture.features.find((f) => f.id === 'west-guard')!
  west.base = [240.5, -3.25, -2170]
  assert.deepEqual(editor.game.world, defineWorld(expected))
  assert.equal(editor.pendingCount, 0)
  assert.ok(editor.travelLayout('undo').ok)
  assert.deepEqual(editor.game.world, defineWorld(expected))
  assert.ok((await editor.travelGame('undo')).ok)
  assert.deepEqual(editor.game.world, defineWorld(source))
})
test('unconfirmed position across a concurrent field edit, bad number or deletion never overwrites the world', async () => {
  const e = setup()
  e.beginMotion('view')
  e.moveAxis('view', 2, '')
  assert.ok(!(await e.commitMotion('view')).ok)
  assert.equal(e.game.revision, 0)
  e.moveAxis('view', 2, '-1540')
  e.input('pinned', 'height', '523')
  await e.commit('pinned')
  const checkpoint = e.game
  const failure = await e.commitMotion('view')
  assert.ok(!failure.ok)
  assert.equal(failure.error.code, 'revision.conflict')
  assert.deepEqual(failure.error.path, ['architecture', 'features', 'west-guard', 'base'])
  assert.equal(e.motions.get('view')!.values[2], '-1540')
  assert.equal(e.game, checkpoint)
  await e.edit([{ kind: 'remove', document: 'world', id: 'west-guard', revision: 1 }])
  const deleted = await e.commitMotion('view')
  assert.ok(!deleted.ok)
  assert.equal(deleted.error.code, 'feature.missing')
  e.discard('view')
  assert.equal(e.pendingCount, 0)
})
test('an out of range translation identifies the offending bridge control point and axis', async () => {
  const e = setup()
  e.select('scene', 'causeway')
  e.beginMotion('view')
  e.moveAxis('view', 2, '-48000')
  const result = await e.commitMotion('view')
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'position.range')
  assert.deepEqual(result.error.path, ['architecture', 'features', 'causeway', 'path', 2, 2])
  assert.deepEqual(e.game.world, defineWorld(source))
  assert.equal(e.pendingCount, 1)
})
test('screen axis travel inverts perspective independently on X Y Z and rejects a line of sight', () => {
  const poses: Pose[] = [
    { eye: [-100, 394, 2340], target: [100, 196, -1300], fov: 51 },
    { eye: [1100, 1010, -3550], target: [-95, 282, -2170], fov: 42 },
  ]
  const pos: Vec3 = [-95, 282, -2170]
  for (const pose of poses) {
    const camera = new PerspectiveCamera(pose.fov, 848 / 430, 0.5, 50000)
    camera.position.set(...pose.eye)
    camera.lookAt(...pose.target)
    camera.updateMatrixWorld(true)
    const project = (p: Vec3) => {
      const v = new Vector3(...p).project(camera)
      return [(v.x + 1) * 424, (1 - v.y) * 215]
    }
    const [x, y] = project(pos)
    const center = projectHandles(pose, [848, 430], pos)!
    assert.ok(Math.abs(center.x - x) + Math.abs(center.y - y) < 1e-7)
    assert.equal(center.axes.length, 3)
    for (const item of center.axes) {
      for (const amount of [-120.25, 50, 175.5]) {
        const other: Vec3 = [...pos]
        other[item.axis] += amount
        const [a, b] = project(other)
        const meters = axisTravel(item, a - x, b - y)!
        assert.ok(Math.abs(meters - amount) < 1e-6, JSON.stringify({ amount, meters, item }))
        assert.ok(
          Math.abs(axisTravel(item, a - x - item.uy * 11, b - y + item.ux * 11)! - amount) < 1e-6,
        )
      }
    }
  }
  const front: Pose = { eye: [0, 0, 10], target: [0, 0, 0], fov: 40 }
  assert.deepEqual(
    projectHandles(front, [1024, 768], [0, 0, 0])!.axes.map((x) => x.axis),
    [0, 1],
  )
  assert.equal(projectHandles(front, [1024, 768], [0, 0, 20]), undefined)
})
test('the wire preview samples actual engine sections and bounds per-frame work', () => {
  const world = defineWorld(source)
  const sections = generate(world.architecture.features, world.seed)
  for (const f of world.architecture.features) {
    const boxes = guideBoxes(sections, f.id!)
    assert.ok(boxes.length > 0 && boxes.length <= 48)
    assert.ok(boxes.every((box) => box.length === 8))
    const allowed = sections.filter((s) => s.generator === f.id)
    for (const box of boxes) {
      const avg = box.reduce((sum, v) => sum.add(new Vector3(...v)), new Vector3()).divideScalar(8)
      assert.ok(allowed.some((s) => avg.distanceTo(new Vector3(...s.center)) < 1e-6))
    }
  }
})
