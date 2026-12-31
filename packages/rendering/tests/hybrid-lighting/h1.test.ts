import assert from 'node:assert/strict'
import test from 'node:test'
import * as scan from '../../../../examples/rendering/spatial-scan/offline'
import * as room from '../gpu/lighting.world'
import { render } from '@everlight/rendering'
import * as device from '@everlight/rendering/device'
import * as lighting from '../../src/lighting/policy'
import { dataOf } from '../../src/offline/frame'

test('Policies and individual provider edits preserve the observation on both routes', () => {
  const base = lighting.progressive()
  const expanded = render.define(
    'lighting.progressive',
    lighting.direct(),
    render.compose(
      lighting.volume(),
      lighting.capture(),
      lighting.visibility(),
      lighting.irradiance(),
      lighting.reflection(),
      lighting.refresh(),
    ),
  )
  assert.equal(render.serialize(base), render.serialize(expanded))
  const distance = render.define(
    'check.distance',
    base,
    render.override(lighting.visibility({ mode: 'distance' })),
  )
  const removed = render.define('check.none', distance, render.remove('lighting.visibility', 'feature'))
  const restored = render.define('check.restored', removed, lighting.visibility())
  for (const source of [
    dataOf(scan.scanFrame(0, { time: 7.68 })).scene.document,
    dataOf(scan.scanFrame(1, { time: 7.68 })).scene.document,
    room.lit('lab'),
  ]) {
    const before = render.serialize(source)
    for (const compute of [true, false]) {
      const d = device.createRecordingDevice({ compute })
      try {
        const plan = (policy: typeof base) => {
          const doc = lighting.compose(source, policy)
          const plan = render.compile(render.parse(render.serialize(doc)), d.capabilities)
          return plan.modules
            .map((m) => [m.id, m.fills, m.code])
            .sort(([a], [b]) => String(a).localeCompare(String(b)))
        }
        const a = plan(lighting.direct())
        assert.ok(a.some(([, s]) => s === 'sun.visibility'))
        const b = plan(base)
        assert.ok(b.some(([, s]) => s === 'probe.irradiance'))
        assert.notDeepEqual(plan(distance), b)
        assert.ok(!plan(removed).some(([, s]) => s === 'lighting.support'))
        assert.deepEqual(plan(restored), b)
      } finally {
        d.dispose()
      }
    }
    assert.equal(render.serialize(source), before)
  }
})
test('Reject a broken producer and out-of-contract policy parameters', () => {
  assert.throws(() => lighting.volume({ spacingM: 0 }))
  assert.throws(() => lighting.refresh({ targetMs: -1 }))
  assert.throws(
    () =>
      lighting.compose(
        room.lit('lab'),
        render.define('broken', lighting.progressive(), render.remove('lighting.capture', 'feature')),
      ),
    /complete producer/,
  )
})
