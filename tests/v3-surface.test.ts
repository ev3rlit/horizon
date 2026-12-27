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
