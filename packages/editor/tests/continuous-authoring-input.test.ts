import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { openFrameInput, notifySelection, pinEvidence } from '../src/continuous/input'
import { cameraFor } from '../src/continuous/scene'
import { startWorkspace } from '../src/continuous/session'
import {
  desk,
  presentation,
  projectNote,
  pointOnScreen,
  localAnchor,
  type ScreenPoint,
  type Camera,
} from '../src/continuous/workspace'

const host = 'editor-1',
  view = 'A · 플레이'
function display(revision: number, tick: number, yaw = 0) {
  const lens = cameraFor({ wing: 'east', yaw })
  return {
    revision,
    tick,
    frame: (tick * 1000) / 60,
    size: [1280, 720] as const,
    material: 'v1',
    camera: lens.matrixWorld.toArray(),
    projection: lens.projectionMatrix.toArray(),
  }
}

async function playing(t: TestContext) {
  const s = await startWorkspace()
  t.after(s.close)
  // Call through to the live player and rigid body, including in the positive controls.
  const pushed = t.mock.method(s, 'push'),
    sent = t.mock.method(s, 'event'),
    parked = t.mock.method(s, 'park')
  const observed = () => [pushed.mock.callCount(), sent.mock.callCount(), parked.mock.callCount()]
  const surface = presentation(host, 'A', view, 1)
  const inputs = openFrameInput(s, host, view)
  const visible = surface.stage()(display(100, 0))!
  assert.equal(inputs.confirm(visible), 'confirmed')
  return { s, inputs, observed, surface, visible }
}

test('T05 | a local camera edit cannot drive the foreground player or cart', async (t) => {
  const { s, inputs, observed, visible } = await playing(t)
  const level: Camera = { yaw: 0, time: 2, tool: 'placement', selection: 'east' }
  const model: Camera = { yaw: 0, time: 3, tool: 'model', selection: 'east' }
  const stages = [presentation(host, 'B', 'level', 1), presentation(host, 'B', 'model', 1)]
  const a = stages[0].stage()(display(0, level.time * 60, level.yaw))!
  const before = stages[1].stage()(display(0, model.time * 60, model.yaw))!
  assert.deepEqual(a.camera, before.camera)
  model.yaw += 90
  const after = stages[1].stage()(display(0, model.time * 60, model.yaw))!
  s.advance()
  assert.notDeepEqual(a.camera, after.camera)
  assert.deepEqual(
    [level.yaw, model.yaw, a.tick, after.tick, level.tool, model.tool],
    [0, 90, 120, 180, 'placement', 'model'],
  )
  assert.equal(stages[0].current, a)
  assert.equal(inputs.confirm(after), 'rejected')
  assert.equal(inputs.accepts(visible), true)
  assert.deepEqual(observed(), [0, 0, 0])
  assert.equal(inputs.push('east', visible), 'consumed')
  s.advance()
  assert.deepEqual(observed(), [1, 0, 0])
  assert.equal(s.passage.read().step, 1)
})

test('T06 | one notification per receiving store, even for the two ends of a shared selection', (t) => {
  const spec = desk()
  spec.follows.push(['level', 'play'])
  const receivers = {
    level: t.mock.fn((_id: string) => {}),
    play: t.mock.fn((_id: string) => {}),
    model: t.mock.fn((_id: string) => {}),
    attributes: t.mock.fn((_id: string) => {}),
  }
  const log = () => Object.values(receivers).map((fn) => fn.mock.calls.map((c) => c.arguments[0]))
  notifySelection(spec, 'level', 'w1', receivers)
  assert.deepEqual(log(), [['w1'], ['w1'], ['w1'], []])
  assert.equal(spec.pin.event, 'e1')
  const cycle = structuredClone(spec)
  cycle.follows.push(['model', 'level'])
  assert.throws(() => notifySelection(cycle, 'level', 'e1', receivers), /cycle/)
  assert.deepEqual(log(), [['w1'], ['w1'], ['w1'], []])
  const both = { ...receivers, model: receivers.level }
  notifySelection(spec, 'model', 'e1', both, ['model', 'level'])
  notifySelection(spec, 'level', 'w1', both, ['model', 'level'])
  assert.deepEqual(log(), [['w1', 'e1', 'w1'], ['w1', 'e1', 'w1'], ['w1'], []])
})

test('T09 T11 | pin a screen gesture and local point to one displayed camera while the producer moves', async (t) => {
  const { s, inputs, surface, observed } = await playing(t)
  const data = display(100, 120)
  const frame = surface.stage()(data)!
  assert.equal(inputs.confirm(frame), 'confirmed')
  const points: ScreenPoint[] = [
    [320 / 1280, 180 / 720],
    [960 / 1280, 540 / 720],
  ]
  const line = pinEvidence({ author: 'p', id: 'f1', intent: '통로', expires: 1000, frame, line: points })
  const local = [1, 0, 0]
  const note = pinEvidence({
    author: 'p',
    id: 'f2',
    intent: '기둥',
    expires: 1000,
    frame,
    target: {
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
      local,
    },
  })
  const previous = structuredClone(frame)
  points.length = 0
  local.fill(-1)
  const next = display(100, 121, 32)
  const rotated = surface.stage()(next)!
  inputs.confirm(rotated)
  // Mutate the arrays in the old receipt, as a camera adapter recycling scratch memory might do.
  data.camera.fill(0)
  data.projection.fill(0)
  assert.deepEqual(localAnchor(note.target.local, Math.PI / 2, [2, 0, 3]), [2, 0, 2])
  assert.equal(inputs.accepts(frame), false)
  assert.deepEqual(note.frame, previous)
  assert.deepEqual(line.frame, previous)
  assert.ok(Object.isFrozen(line.frame.camera) && Object.isFrozen(line.line[0]))
  assert.equal(projectNote(line, 'p', ['e1'], 121)?.status, 'screen')
  assert.equal('target' in line, false)
  assert.deepEqual(line.line, [
    [0.25, 0.25],
    [0.75, 0.75],
  ])
  assert.deepEqual(
    line.line.map((p) => pointOnScreen(p, line.frame.size, [1000, 1000])),
    [
      [250, 359.375],
      [750, 640.625],
    ],
  )
  assert.deepEqual(observed(), [0, 0, 0])
  assert.equal(s.passage.read().step, 0)
  assert.equal(inputs.push('east', rotated), 'consumed')
  s.advance()
  assert.deepEqual(observed(), [1, 0, 0])
  assert.equal(s.passage.read().step, 1)
})

test('X08 T18 X06 | two delayed display cycles, no stale interaction and one verified push after publication', async (t) => {
  const { s, inputs, surface, observed, visible } = await playing(t)
  await s.edit({ east: 4800 })
  await s.compare(['east'])
  s.push('east', true)
  for (let i = 0; i < 120; i++) s.advance()
  const approved = s.doc.approve(s.pair!.review)
  const start = s.tick
  assert.equal(s.doc.apply(approved).revision, 101)
  assert.equal(inputs.accepts(visible), false)
  assert.equal(inputs.push('east', visible), 'rejected')
  assert.equal(inputs.push('east'), 'queued')
  assert.equal(inputs.push('east'), 'rejected')
  const confirm = surface.stage()
  for (const input of ['damage', 'key'] as const) {
    s.event(input)
    s.advance()
    assert.equal(inputs.confirm(visible), 'rejected')
    assert.equal(inputs.pending, true)
    assert.equal(inputs.accepts(visible), false)
    assert.equal(s.passage.read().step, 0)
    assert.equal(observed()[0], 1) // Only the T/K comparison above.
  }
  assert.deepEqual([s.tick - start, s.hp, s.key], [2, 90, 1])
  const latest = confirm(display(101, s.tick))!
  assert.equal(inputs.confirm(latest), 'consumed')
  assert.equal(inputs.confirm(latest), 'rejected')
  assert.equal(inputs.pending, false)
  assert.deepEqual(observed(), [2, 2, 0])
  assert.equal(inputs.accepts(latest), true)
  for (let i = 0; i < 120; i++) s.advance()
  assert.deepEqual([s.passage.read().contacts, s.passage.read().passed], [0, 81])
  assert.deepEqual(observed(), [2, 2, 0])
})

test('X08 | an obsolete revision, lost surface or replaced birth cannot inherit a queued command', async (t) => {
  const { s, observed, surface, visible } = await playing(t)
  let birth = 'e1'
  const input = openFrameInput(s, host, view, () => birth)
  input.confirm(visible)
  await s.edit({ east: 4800 })
  await s.compare(['east'])
  s.push('east', true)
  for (let i = 0; i < 120; i++) s.advance()
  assert.equal(s.doc.apply(s.doc.approve(s.pair!.review)).revision, 101)
  assert.equal(input.push('east'), 'queued')
  assert.equal(s.doc.undo().revision, 102)
  assert.equal(input.confirm(surface.stage()(display(102, s.tick))!), 'rejected')
  assert.equal(s.doc.redo().revision, 103)
  assert.equal(input.push('east'), 'queued')
  birth = 'e2'
  assert.equal(input.confirm(surface.stage()(display(103, s.tick))!), 'rejected')
  assert.equal(s.doc.undo().revision, 104)
  assert.equal(input.push('east'), 'queued')
  const delayed = surface.stage()
  assert.equal(input.reset(), true)
  assert.equal(input.confirm(delayed(display(104, s.tick))!), 'rejected')
  surface.invalidate()
  assert.equal(input.confirm(surface.stage()(display(104, s.tick))!), 'confirmed')
  assert.equal(input.pending, false)
  assert.deepEqual(observed(), [1, 0, 0])
  assert.equal(s.passage.read().step, 0)
})
