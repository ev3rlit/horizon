import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render, type Document } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import * as lighting from '@everlight/rendering/lighting'
import { linkProgram } from '../../src/shader'
import { recordingCapabilities } from '../../src/device/recording'
import { lit } from '../gpu/lighting.world'

const source = lit('panels')
const field = lighting.virtualized()
const document = (policy: Document) => lighting.compose(source, policy)
const wire = (d: Document) => render.parse(render.serialize(d))
const boxes = (d: Document) =>
  render.compile(wire(d), recordingCapabilities).modules.find((m) => m.fills === 'environment.probes')

for (const compute of [false, true]) {
  test(
    'P4 surface reflection keeps its own oriented plane in both the visible and measured query, compute=' +
      compute,
    () => {
      const device = createRecordingDevice({ compute })
      try {
        const measured = render.define(
          'measured',
          field,
          lighting.layers({ hybrid: true, virtual: true }),
        )
        const plan = render.compile(wire(document(measured)), device.capabilities)
        const box = plan.modules.find((m) => m.fills === 'environment.probes')!
        assert.deepEqual(
          box.uniforms!.probes_planes.value,
          boxes(document(field))!.uniforms!.probes_planes.value,
        )
        assert.match(render.serialize(document(measured)), /lighting\.normals/)
        assert.match(box.code, /p-u\.probes_centers/)
        assert.doesNotMatch(box.code, /cell_center|cell_rows/)
        for (const id of ['lighting.ambient', 'lighting.layerIndirect', 'lighting.layerAmbient']) {
          const row = plan.passes.find((p) => p.pass.id === id)!
          const program = linkProgram(row, 0, plan, compute ? 'wgsl' : 'glsl')
          const text = program.wgsl?.source.code ?? program.glsl!.fragment.code
          assert.match(text, /probes_planes/)
          assert.match(text, /cell_visibility/)
        }
      } finally {
        device.dispose()
      }
    },
  )
}
test('P4 reflected contact follows the same distance contract even at zero', () => {
  for (const maxErrorM of [0, 0.00001, 0.005]) {
    const policy = render.define('contact', field, render.override(lighting.receivers({ maxErrorM })))
    const box = boxes(document(policy))!
    assert.equal(box.uniforms!.probes_error_m.value, maxErrorM)
    assert.equal(box.uniforms!.probes_error_m.unit, 'm')
    assert.match(box.code, /min\(u\.probes_error_m,/)
  }
  assert.throws(() => lighting.receivers({ maxErrorM: 0.0051 }))
})
test('P4 surface policy refuses a substituted grid probe or an untrusted plane binding', () => {
  const linked = document(field)
  const plain = render.define('unoriented', linked, render.override(lighting.reflection()))
  assert.throws(() => render.compile(wire(plain), recordingCapabilities), /disagree with their role/)
  const changed = render.serialize(linked).replaceAll('"lighting.normals"', '"lighting.tangents"')
  assert.notEqual(changed, render.serialize(linked))
  assert.throws(
    () => render.compile(render.parse(changed), recordingCapabilities),
    /disagree with their role/,
  )
})
test('P4 a grid box keeps its original declaration. Removing and restoring reflection is compositional', () => {
  const serialized = render.serialize(field)
  const grid = render.define(
    'grid',
    field,
    render.override(lighting.irradiance({ reconstruction: 'grid' })),
    render.override(lighting.volume({ placement: 'grid' })),
  )
  const previous = lighting
    .reflection()
    .implementations[0].modules!.find((m) => m.id === 'lighting.boxes')
  assert(previous)
  assert.deepEqual(boxes(document(grid)), previous)
  assert.deepEqual(boxes(document(lighting.progressive())), previous)
  assert(!previous.uniforms!.probes_planes)
  const diffuse = render.define('noMirror', field, render.remove(lighting.reflection.id, 'feature'))
  assert(!boxes(document(diffuse)))
  const restored = render.define('mirror', diffuse, lighting.reflection())
  assert.deepEqual(boxes(document(restored)), boxes(document(field)))
  assert.equal(render.serialize(field), serialized)
})
