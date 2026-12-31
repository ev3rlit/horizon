import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render, type Document } from '@everlight/rendering'
import * as lighting from '@everlight/rendering/lighting'
import { createRecordingDevice } from '@everlight/rendering/device'
import * as room from '../gpu/lighting.world'

function expanded() {
  return render.define(
    'lighting.virtualized',
    lighting.progressive(),
    render.compose(
      lighting.receivers({ source: 'visible', maxErrorM: 0.005 }),
      render.override(lighting.volume({ spacingM: 2, levels: 3, placement: 'surface' })),
      render.override(lighting.refresh({ targetMs: 2, maxAgeMs: 500, priority: 'uncovered' })),
      render.override(lighting.irradiance({ order: 2, reconstruction: 'surface' })),
      lighting.history({ maxLagTicks: 1 }),
    ),
  )
}
const roundTrip = (doc: Document) => render.parse(render.serialize(doc))
const roles = (doc: Document) => Object.fromEntries(doc.features.map((f) => [f.id, f]))
const code = (reason: string) => (e: unknown) =>
  (e as { data?: { code?: string } }).data?.code === reason

test('P0 V expands to individual versioned roles. Editing survives a wire round trip without changing B', () => {
  const original = lighting.progressive()
  const saved = render.serialize(original)
  for (const old of [
    lighting.volume(),
    lighting.refresh({ targetMs: 1 }),
    lighting.irradiance({ order: 2 }),
  ]) {
    assert.equal(old.version, 1)
    assert.deepEqual(roles(original)[old.id].version, old.version)
  }
  const field = lighting.virtualized()
  assert.equal(render.serialize(field), render.serialize(expanded()))
  const copy = roundTrip(field)
  const sum = render.define('study.sum', copy, render.override(lighting.refresh({ priority: 'sum' })))
  const current = roundTrip(
    render.define('study.current', sum, render.remove('lighting.history', 'feature')),
  )
  assert(!roles(current)['lighting.history'])
  const restored = render.define(
    'study.restored',
    current,
    lighting.history(),
    render.override(lighting.refresh({ priority: 'uncovered' })),
  )
  assert.deepEqual(roles(copy), roles(roundTrip(restored)))
  assert.equal(render.serialize(original), saved)
  assert.throws(
    () => render.withParameters(roles(copy)['lighting.refresh'], { priority: 'sum' }),
    code('render.definition'),
  )
  assert.equal(render.withParameters(roles(field)['lighting.refresh'], { priority: 'sum' }).version, 2)
  assert.throws(() => lighting.receivers({ maxErrorM: 0.006 }), code('render.parameter'))
  assert.throws(() => lighting.history({ maxLagTicks: 2 }), code('render.parameter'))
  assert.throws(
    () => render.define('study.conflict', copy, lighting.refresh({ priority: 'sum' })),
    code('render.duplicate'),
  )
})

test('P0 rejects incomplete and incompatible policies before producing a plan', () => {
  const source = room.lit('linked')
  const policy = lighting.virtualized()
  for (const f of [
    lighting.receivers,
    lighting.volume,
    lighting.capture,
    lighting.irradiance,
    lighting.refresh,
  ]) {
    assert.throws(
      () =>
        lighting.compose(source, render.define('study.partial', policy, render.remove(f.id, 'feature'))),
      code('render.lighting.role'),
    )
  }
  for (const feature of [lighting.volume(), lighting.volume({ placement: 'grid' })]) {
    assert.throws(
      () => lighting.compose(source, render.define('study.grid', policy, render.override(feature))),
      /surface placement/,
    )
  }
  const missing = render.define(
    'study.noReceivers',
    lighting.progressive(),
    render.override(lighting.refresh({ priority: 'uncovered' })),
  )
  assert.throws(() => lighting.compose(source, missing), /requires visible receivers/)
  const wire = render.serialize(policy)
  const wrong = JSON.parse(wire)
  wrong.features.find((f: { id: string }) => f.id === 'lighting.receivers').parameters.maxErrorM.unit =
    'ms'
  assert.throws(() => lighting.compose(source, render.parse(JSON.stringify(wrong))), /unit/)
  assert.equal(render.serialize(policy), wire)
})

for (const compute of [false, true])
  test('P0 precompile validation and native order, compute=' + compute, () => {
    const device = createRecordingDevice({ compute })
    try {
      const source = room.lit('wire')
      const compile = (d: Document) => render.compile(roundTrip(d), device.capabilities)
      const field = lighting.compose(source, lighting.virtualized())
      const baseline = compile(field)
      const passes = baseline.passes.map((p) => p.pass.id)
      assert(passes.indexOf('lighting.observeSurface') < passes.indexOf('lighting.ambient'))
      assert(passes.indexOf('lighting.collectReceivers') > passes.indexOf('present.show'))
      assert(!baseline.resources.some(({ resource }) => resource.id === 'lighting.layerIndirect'))
      for (const original of [lighting.direct(), lighting.progressive()]) {
        const old = compile(lighting.compose(source, original))
        assert(!old.resources.some((r) => r.resource.id.startsWith('lighting.receiver')))
      }
      const swapped = render.define(
        'study.grid',
        lighting.virtualized(),
        render.override(lighting.irradiance({ reconstruction: 'grid' })),
        render.override(lighting.volume({ placement: 'grid' })),
        render.override(lighting.refresh({ priority: 'ordered' })),
      )
      const grid = compile(lighting.compose(source, swapped))
      assert.equal(grid.modules.find((m) => m.fills === 'probe.irradiance')?.id, 'lighting.diffuse')
      const raw = render.serialize(field)
      type Role = {
        version: number
        parameters: Record<string, { unit: string }>
        implementations: Array<{
          passes: Array<{ reads: unknown[] }>
          modules: Array<{ id: string; code: string }>
        }>
      }
      const damaged = (id: string, edit: (f: Role) => void) => {
        const parsed = JSON.parse(raw)
        edit(parsed.features.find((f: { id: string }) => f.id === id))
        assert.throws(() => compile(render.parse(JSON.stringify(parsed))), code('render.lighting.role'))
      }
      damaged('lighting.volume', (f) => (f.version = 1))
      damaged('lighting.receivers', (f) => (f.parameters.maxErrorM.unit = 'ms'))
      damaged('lighting.receivers', (f) => f.implementations[0].passes[1].reads.pop())
      damaged(
        'lighting.capture',
        (f) =>
          (f.implementations[0].modules.find((m) => m.id === 'probes.capture')!.code += '\n// changed'),
      )
      assert.equal(compile(field), baseline)
    } finally {
      device.dispose()
    }
  })

test('P0 legacy diagnostics may split the reflection input without weakening V', () => {
  const role = lighting.reflection()
  const boxes = role.implementations[0].modules!.find((m) => m.fills === 'environment.probes')!
  const split = render.extend(
    role,
    render.override({
      ...boxes,
      uniforms: {
        ...boxes.uniforms,
        probes_count: render.uniform('u32', render.input('analysis.boxes')),
      },
    }),
  )
  const patch = (base: Document) =>
    lighting.compose(room.lit('split'), render.define('analysis.split', base, render.override(split)))
  assert.doesNotThrow(() => patch(lighting.progressive()))
  assert.throws(() => patch(lighting.virtualized()), code('render.lighting.role'))
})
