// Contract witness only. V carries the proposed parameters over B's existing parts.
// This fixture must not be submitted or reported as a virtual lighting implementation.
import assert from 'node:assert/strict'
import { render, type Document } from '@everlight/rendering'
import * as lighting from '@everlight/rendering/lighting'
import * as features from '@everlight/rendering/features'
import * as device from '@everlight/rendering/device'
import * as room from '../../../../../../packages/rendering/tests/gpu/lighting.world.ts'
import * as hybrid from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'

// Preserve the public role IDs. The old one-argument calls keep their original wire format.
const receivers = render.defineFeature({
  id: 'lighting.receivers',
  category: 'lighting',
  description: 'Require committed visible surface correspondence.',
  parameters: {
    source: render.parameter.choice('visible', ['visible'], 'Native first hit.'),
    maxErrorM: render.parameter.number(0.005, 'Maximum displacement error.', {
      unit: 'm',
      minimum: 0,
      maximum: 0.005,
    }),
  },
  build: () => [],
})
const history = render.defineFeature({
  id: 'lighting.history',
  category: 'lighting',
  description: 'Limit reuse of a submitted view.',
  parameters: {
    maxLagTicks: render.parameter.integer(1, 'Maximum age of the previous accepted observation.', {
      unit: 'tick',
      minimum: 1,
      maximum: 1,
    }),
  },
  build: () => [],
})
const volume = render.defineFeature({
  ...lighting.volume,
  version: 2,
  parameters: {
    ...lighting.volume.parameters,
    placement: render.parameter.choice('grid', ['grid', 'surface'], 'Capture placement.'),
  },
  build: ({ spacingM, levels }) => lighting.volume.build({ spacingM, levels }),
})
const refresh = render.defineFeature({
  ...lighting.refresh,
  version: 2,
  parameters: {
    ...lighting.refresh.parameters,
    priority: render.parameter.choice('ordered', ['ordered', 'sum', 'uncovered'], 'Rank a bounded set.'),
  },
  build: ({ targetMs, maxAgeMs }) => lighting.refresh.build({ targetMs, maxAgeMs }),
})
const irradiance = render.defineFeature({
  ...lighting.irradiance,
  version: 2,
  parameters: {
    ...lighting.irradiance.parameters,
    reconstruction: render.parameter.choice('grid', ['grid', 'surface'], 'Support partition.'),
  },
  build: ({ order }) => lighting.irradiance.build({ order }),
})

function expanded() {
  return render.define(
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
}
function virtualized(base = lighting.progressive()) {
  return render.define(
    'study.virtualized',
    base,
    render.compose(
      receivers(),
      render.override(volume({ placement: 'surface' })),
      render.override(refresh({ priority: 'uncovered' })),
      render.override(irradiance({ reconstruction: 'surface' })),
      history(),
    ),
  )
}
function finish(doc: Document) {
  return render.define(
    doc.id + '.proof',
    doc,
    features.clusteredLights({ lights: 128, columns: 20, rows: 18, slices: 32 }),
    features.colorGrading({ exposure: -3.75, contrast: 1.24 }),
  )
}
function survey(id: string, doc: Document) {
  return finish(render.define(id, doc, lighting.horizon(), lighting.horizonExposure({ stops: 5.75 })))
}
const stock = hybrid.surveyLighting()
const v = virtualized()
export const policies = {
  A: finish(lighting.direct()),
  B: survey('survey.hybrid', lighting.progressive()),
  // The empty 02 witness remains a negative control. Real scene projection
  // uses the public implementation and the original host's policy.
  V: stock.virtual,
}
const wire = render.serialize
const restore = (doc: Document) => {
  const copy = render.parse(wire(doc))
  assert.equal(wire(copy), wire(doc))
  return copy
}
const byId = (doc: Document, id: string) => doc.features.find((f) => f.id === id)
function roleMap(doc: Document) {
  return Object.fromEntries(doc.features.map((f) => [f.id, f]))
}
// Fixture-level linking rules, in addition to render.parse's structural checks.
function validate(doc: Document) {
  const required = [receivers, volume, refresh, irradiance, lighting.capture]
  for (const def of [...required, history]) {
    const f = byId(doc, def.id)
    if (!f && def.id === history.id) continue
    if (!f) throw Error('role.' + def.id)
    if (f.version !== def.version) throw Error('version.' + def.id)
    assert.deepEqual(Object.keys(f.parameters).sort(), Object.keys(def.parameters).sort())
    for (const [name, p] of Object.entries(def.parameters)) {
      if (f.parameters[name].unit !== p.unit) throw Error('unit.' + def.id + '.' + name)
    }
    const options = Object.fromEntries(Object.entries(f.parameters).map(([k, p]) => [k, p.value]))
    def(options)
  }
  if (
    byId(doc, irradiance.id)?.parameters.reconstruction.value === 'surface' &&
    byId(doc, volume.id)?.parameters.placement.value !== 'surface'
  )
    throw Error('placement.grid')
  return doc
}
assert.equal(wire(expanded()), wire(lighting.progressive()))
assert.equal(wire(virtualized(expanded())), wire(v))
assert.equal(wire(policies.A), wire(stock.direct))
assert.equal(wire(policies.B), wire(stock.hybrid))
const saved = wire(v)
const copy = validate(restore(v))
for (const def of [lighting.volume, lighting.capture, lighting.refresh, lighting.irradiance]) {
  const incomplete = render.define('study.partial', copy, render.remove(def.id, 'feature'))
  assert.throws(() => validate(incomplete), new RegExp('role.' + def.id))
}
// Frozen order -> changed placement -> changed reconstruction. One changed role per edge.
const moved = render.define('study.moved', copy, render.override(irradiance({ reconstruction: 'grid' })))
const grid = render.define('study.grid', moved, render.override(volume({ placement: 'grid' })))
const sum = render.define('study.gridSum', grid, render.override(refresh({ priority: 'sum' })))
const ordered = render.define('study.gridOrder', sum, render.override(refresh({ priority: 'ordered' })))
for (const [a, b, id] of [
  [ordered, sum, refresh.id],
  [sum, grid, refresh.id],
  [grid, moved, volume.id],
  [moved, copy, irradiance.id],
] as const) {
  const left = roleMap(validate(restore(a))),
    right = roleMap(validate(restore(b)))
  assert.deepEqual(Object.keys(left).sort(), Object.keys(right).sort())
  assert.deepEqual(
    Object.keys(left).filter((k) => JSON.stringify(left[k]) !== JSON.stringify(right[k])),
    [id],
  )
}
const changed = render.define('study.sum', copy, render.override(refresh({ priority: 'sum' })))
const current = render.define('study.current', changed, render.remove(history.id, 'feature'))
assert.equal(byId(current, history.id), undefined)
const back = render.define(
  'study.restored',
  validate(restore(current)),
  history(),
  render.override(refresh({ priority: 'uncovered' })),
)
assert.deepEqual(roleMap(restore(back)), roleMap(copy))
assert.equal(wire(v), saved)
assert.throws(
  () => render.withParameters(byId(copy, refresh.id)!, { priority: 'sum' }),
  (e) => code(e) === 'render.definition',
)
assert.throws(
  () => history({ maxLagTicks: 2 }),
  (e) => code(e) === 'render.parameter',
)
assert.throws(
  () => render.define('study.duplicate', copy, refresh({ priority: 'sum' })),
  (e) => code(e) === 'render.duplicate',
)
assert.throws(
  () => validate(render.define('study.missing', copy, render.remove(receivers.id, 'feature'))),
  /role.lighting.receivers/,
)
assert.throws(
  () => validate(render.define('study.mix', copy, render.override(volume()))),
  /placement.grid/,
)
const wrong = JSON.parse(wire(v))
wrong.features.find((f: { id: string }) => f.id === receivers.id).parameters.maxErrorM.unit = 'ms'
assert.throws(() => validate(render.parse(JSON.stringify(wrong))), /unit.lighting.receivers.maxErrorM/)
assert.throws(
  () => receivers({ maxErrorM: 0.0051 }),
  (e) => code(e) === 'render.parameter',
)
const badVersion = JSON.parse(wire(v))
badVersion.features.find((f: { id: string }) => f.id === volume.id).version = 1
assert.throws(() => validate(render.parse(JSON.stringify(badVersion))), /version.lighting.volume/)
function code(e: unknown) {
  return (e as { data?: { code?: string } })?.data?.code
}
const source = room.lit('contract')
const original = wire(source)
assert.throws(
  () =>
    lighting.compose(
      source,
      render.define('study.hole', v, render.remove(lighting.capture.id, 'feature')),
    ),
  (e) => code(e) === 'render.lighting.role',
)
for (const compute of [true, false]) {
  const recorder = device.createRecordingDevice({ compute })
  try {
    const compile = (p: Document) =>
      render.compile(restore(lighting.compose(source, p)), recorder.capabilities)
    const slots = (p: Document) =>
      compile(p)
        .modules.filter((m) => m.fills)
        .map((m) => [m.fills, m.id])
        .sort()
    const passes = (p: Document) =>
      compile(p).passes.map(({ pass, method, after }) => [pass.id, method, [...after].sort()])
    for (const empty of [v, virtualized(expanded()), back])
      assert.throws(
        () => compile(empty),
        (e) => code(e) === 'render.lighting.role',
      )
    assert.deepEqual(passes(expanded()), passes(lighting.progressive()))
    const live = lighting.virtualized()
    const withSlots = slots(live)
    assert.deepEqual(withSlots, slots(restore(live)))
    assert.deepEqual(
      withSlots.filter(([s]) => s === 'probe.irradiance'),
      [['probe.irradiance', 'lighting.surfaceDiffuse']],
    )
    const off = render.define(
      'study.noVisibility',
      live,
      render.remove(lighting.visibility.id, 'feature'),
    )
    assert(!slots(off).some(([s]) => s === 'lighting.support'))
    assert.deepEqual(slots(render.define('study.on', off, lighting.visibility())), withSlots)
    assert.equal(wire(source), original)
  } finally {
    recorder.dispose()
  }
}
console.log(
  'P0/P3: A and B exact, 02 placeholder refused, executable V, role roundtrips and invalid links checked on two recording profiles.',
)
