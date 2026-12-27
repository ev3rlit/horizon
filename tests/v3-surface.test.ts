import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  depthAllows,
  displayInput,
  hitFrame,
  hitPanel,
  marker,
  worldPanel,
  type SurfaceView,
} from '../packages/game-ui/src/spatial'
import type { UIFrame } from '../packages/game-ui/src/frame'

const cases = JSON.parse(
  readFileSync('docs/features/semantic-spatial-interface/v3/contract-cases.json', 'utf8'),
)
const stamp = { run: 'main', generation: 2, view: 'driver', frame: 17 }
const stable = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, 0.1, 0]
const camera: SurfaceView = {
  ...stamp,
  stable,
  sampled: stable,
  eye: [0, 0, 0],
  viewport: { left: 0, top: 0, width: 1920, height: 1080 },
  renderExtent: [960, 540],
}
const depth = { ...stamp, width: 960, height: 540, values: new Float32Array(960 * 540) }
const frame: UIFrame = {
  width: 400,
  height: 200,
  items: [
    {
      kind: 'control',
      color: '#fff',
      key: 'a',
      action: 'apply',
      x: 80,
      y: 120,
      width: 50,
      height: 60,
      clip: [90, 110, 25, 50],
    },
  ],
}

test('W10 stable positions use CSS dimensions and jittered reversed depth', () => {
  const [px, py] = [960, 540]
  for (const jitter of [-0.002, 0.002, -0.002, 0.002]) {
    const sampled = [...stable]
    sampled[12] = jitter
    assert.deepEqual(marker({ ...camera, sampled }, [0, 0, -5], depth), { x: px, y: py })
  }
  for (const [i, x] of cases.measurement.cameraX.entries()) {
    const p = marker(camera, [-x, 0, -5], depth)!
    assert.ok(Math.abs(p.x - cases.measurement.expectedX[i]) <= 1e-6)
    assert.equal(p.y, py)
  }
  const viewport = { left: 100, top: 50, width: 800, height: 600 }
  assert.deepEqual(marker({ ...camera, viewport }, [0, 0, -5], depth), { x: 500, y: 350 })
  assert.equal(marker(camera, [0, 0, 5], depth), undefined)
  assert.equal(marker(camera, [0, 0, -5], undefined), undefined)
  for (const change of [
    { view: 'other' },
    { frame: 16 },
    { generation: 1 },
    { run: 'other' },
    { width: 1920 },
  ]) {
    assert.equal(marker(camera, [0, 0, -5], { ...depth, ...change }), undefined)
  }
  const values = depth.values.slice()
  values[480 + 270 * 960] = 0.5
  assert.equal(marker(camera, [0, 0, -5], { ...depth, values }), undefined)
  for (const [target, scene, valid] of cases.depth.checks)
    assert.equal(depthAllows(target, scene ?? undefined), valid)
  for (const invalid of [NaN, Infinity, -1, 2]) assert.equal(depthAllows(0.5, invalid), false)
})

test('W11 corner interpolation, front face, finite bounds, occlusion and input clipping agree', () => {
  const panel = worldPanel([0, 0, 0], [0, 0, 1], [0, -1, 0])
  const matrix = [0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0.5, 1]
  const view = { ...camera, eye: [1, 0, 0], sampled: matrix, stable: matrix }
  for (const [name, origin, scene, sample, expected] of cases.panel.hits) {
    const field = { ...depth, frame: sample, values: depth.values.slice().fill(scene ?? NaN) }
    const result = hitPanel(
      frame,
      { view, panel, depth: field },
      { origin, direction: [-Math.sign(origin[0]), 0, 0] },
    )
    assert.equal(Number(!!result), expected, name)
    if (result) {
      assert.equal(result.item.action, 'apply')
      assert.deepEqual(result.point, { x: 100, y: 150 })
    }
  }
  for (const [x, y] of [
    [100, 201],
    [89, 150],
    [115, 150],
    [100, 160],
  ])
    assert.equal(hitFrame(frame, { x, y }), undefined)
  assert.equal(hitFrame(frame, { x: 90, y: 120 })?.key, 'a')
  const disabled = { ...frame.items[0], key: 'blocked', disabled: true }
  assert.equal(hitFrame({ ...frame, items: [...frame.items, disabled] }, { x: 100, y: 150 }), undefined)
  assert.throws(() => worldPanel([0, 0, 0], [1, 0, 0], [2, 0, 0]), /singular/)
})

test('W10 unconfirmed submissions, other views, superseded readbacks and device loss cannot activate', () => {
  const host = displayInput()
  const shown = {
    ...stamp,
    submission: 8,
    inputStamp: 1,
    layoutRevision: 3,
    sourceRevision: 2,
    scale: 1,
    outputExtent: [400, 200] as const,
  }
  assert.equal(host.begin(0, shown), undefined)
  assert.ok(host.confirm(shown))
  assert.equal(host.begin(0, { ...shown, view: 'other' }), undefined)
  assert.equal(host.confirm({ ...shown, submission: 0 }), false)
  const finish = host.begin(0, shown)!
  assert.ok(finish(() => true))
  assert.ok(!finish(() => true))
  const late = host.begin(1, shown)!
  const next = { ...shown, frame: 18, submission: 9 }
  assert.ok(host.confirm(next))
  assert.ok(!late(() => true))
  assert.ok(!host.confirm(shown))
  const lost = host.begin(1, next)!
  host.invalidate()
  assert.ok(!lost(() => true))
  assert.ok(!host.current)
})

import { packets, stride } from '../packages/game-ui/src/gpu-packet'
import { worldInput } from '../packages/game-ui/src/world-input'

test('W09 packed triangles preserve clip, order and tint, reject missing assets, hide stale surfaces', () => {
  const batch = packets({})
  const f: UIFrame = {
    ...frame,
    items: [
      { ...frame.items[0], color: '#cf04' },
      {
        key: 'next',
        kind: 'icon',
        color: '#fff',
        points: [
          [0, 0],
          [1, 0],
          [0, 1],
        ],
        x: 0,
        y: 0,
        width: 1,
        height: 1,
      },
    ],
  }
  const packet = batch.build(f)
  assert.equal(packet.commands.length, 1)
  assert.equal(packet.vertices.length, 9 * stride)
  assert.equal(packet.vertices[5], 1)
  assert.ok(Math.abs(packet.vertices[7] - 68 / 255) < 1e-6)
  assert.deepEqual(Array.from(packet.vertices.slice(12, 16)), [90, 110, 115, 160])
  const panel = worldPanel([1, 0.5, -3], [-2, 0, 0], [0, -1, 0])
  assert.equal(batch.build(f, { panel, view: camera, depth }).commands.length, 1)
  assert.equal(
    batch.build(f, { panel, view: camera, depth: { ...depth, frame: 15 } }).commands.length,
    0,
  )
  assert.equal(batch.build(f, { panel, view: { ...camera, eye: [0, 0, -6] }, depth }).commands.length, 0)
  assert.throws(() => batch.build({ ...f, items: [{ ...f.items[0], kind: 'image' }] }), /image/)
  assert.throws(() => batch.build({ ...f, items: [{ ...f.items[0], color: 'blue' }] }), /color/)
})

test('W05 a surface slider previews 65, commits once, and rejects hidden, revoked or invalidated presses', () => {
  const record = {
    ...stamp,
    submission: 8,
    inputStamp: 1,
    layoutRevision: 3,
    sourceRevision: 2,
    scale: 1,
    outputExtent: [400, 200] as const,
  }
  const slider = { ...frame.items[0], role: 'slider', value: 40, x: 35, width: 100 }
  const calls: unknown[] = []
  let allowed = true
  const pad = worldInput(
    {
      displayed: record,
      pick() {
        return {
          point: { x: 100, y: 150 },
          item: slider,
          confirm: (visible, authorize) => visible && authorize(slider),
        }
      },
      cancel() {},
    },
    {
      authorize: () => allowed,
      onEvent: (action, event) => calls.push([action, event.kind, event.value]),
    },
  )
  const ray = { origin: [0, 0, 1], direction: [0, 0, -1] }
  const go = (phase: 'down' | 'up', visible = true) => pad.dispatch(1, phase, record, ray, visible)
  assert.ok(go('down'))
  assert.ok(go('up'))
  assert.ok(!go('up'))
  assert.deepEqual(calls, [
    ['apply', 'preview', 65],
    ['apply', 'commit', 65],
  ])
  assert.ok(go('down'))
  assert.ok(!go('up', false))
  assert.ok(go('down'))
  allowed = false
  assert.ok(!go('up'))
  allowed = true
  assert.ok(go('down'))
  pad.invalidate()
  assert.ok(!go('up'))
  assert.equal(calls.filter((e) => (e as unknown[])[1] === 'commit').length, 1)
})

test('W10 modal capture, invalid camera depth, zero display scale and stale layout have no valid target', () => {
  const modal = { ...frame.items[0], key: 'dialog', action: undefined, role: 'dialog' }
  assert.equal(hitFrame({ ...frame, items: [...frame.items, modal] }, { x: 100, y: 150 }), undefined)
  assert.equal(
    hitFrame({ ...frame, items: [modal, { ...frame.items[0], modal: 'dialog' }] }, { x: 100, y: 150 })
      ?.key,
    'a',
  )
  const outside = [...stable]
  outside[14] = -0.1
  assert.equal(marker({ ...camera, stable: outside }, [0, 0, -5], depth), undefined)
  const host = displayInput()
  const record = {
    ...stamp,
    submission: 8,
    inputStamp: 1,
    layoutRevision: 3,
    sourceRevision: 2,
    scale: 1,
    outputExtent: [400, 200] as const,
  }
  for (const invalid of [
    { frame: NaN },
    { layoutRevision: -1 },
    { scale: 0 },
    { generation: Infinity },
    { run: '' },
  ]) {
    assert.equal(host.confirm({ ...record, ...invalid }), false)
  }
  assert.equal(host.current, undefined)
  assert.ok(host.confirm(record))
  const delayed = host.begin(17, record)!
  assert.equal(
    delayed(() => {
      host.invalidate()
      return true
    }),
    false,
  )
})

test('W11 camera movement and perspective map a fixed control to the same clipped fragment and texel', () => {
  const c = Math.cos(0.35),
    s = Math.sin(0.35)
  const panel = worldPanel([c, 0.5, -3 + s], [-2 * c, 0, -2 * s], [0, -1, 0])
  const field = { ...depth, width: 200, height: 100, values: new Float32Array(200 * 100) }
  for (const x of cases.measurement.cameraX) {
    const sampled = [-2, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, -1, 2 * x, 0, 1.5, 0]
    const view: SurfaceView = {
      ...camera,
      stable: sampled,
      sampled,
      eye: [x, 0, 0],
      renderExtent: [200, 100],
    }
    const direction = [0.5 * c - x, -0.25, -3 + 0.5 * s]
    const ray = { origin: view.eye, direction }
    const layer = { panel, depth: field, view }
    field.values.fill(0)
    const hit = hitPanel(frame, layer, ray)!
    assert.ok(Math.abs(hit.point.x - 100) < 1e-6 && Math.abs(hit.point.y - 150) < 1e-6)
    const u = Math.floor(100 * (1 + (2 * direction[0]) / direction[2]))
    const v = Math.floor(50 * (1 + (4 * direction[1]) / direction[2]))
    field.values[u + 200 * v] = 0.99
    assert.equal(hitPanel(frame, layer, ray), undefined)
    field.values[u + 200 * v] = 0
    field.values[u + 1 + 200 * v] = 0.99
    assert.ok(hitPanel(frame, layer, ray))
  }
})
