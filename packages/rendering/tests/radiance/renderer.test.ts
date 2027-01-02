import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import * as lighting from '@everlight/rendering/lighting'
import * as radiance from '@everlight/rendering/radiance'
import { freezeFrame } from '@everlight/rendering/offline'
import { linkProgram } from '../../src/shader'
import * as room from '../gpu/lighting.world'

const source = {
  id: 'south',
  position: [0, 3, 1],
  direction: [0, -3, 0],
  right: [2, 3, 0],
  width: 2,
  height: 4,
  luminance: [10, 10, 10],
  range: 30,
} as const
const frame = () =>
  freezeFrame(
    {
      document: room.lit('windows'),
      world: room.sphereWorld(),
      camera: room.sphereCamera,
      size: [320, 192],
    },
    { time: 0 },
  )

test('P0 G01 one emitter provides direct emission and intensity to the same stable capture owner', () => {
  const { light, emissive } = radiance.panel(source)
  assert.deepEqual(emissive, [10, 10, 10])
  assert.equal(light.candela, 80)
  assert.deepEqual(light.color, [1, 1, 1])
  assert.equal(light.direction[1], -1)
  assert.equal(light.right[0], 1)
  const green = radiance.panel({ ...source, luminance: [0, 1, 0] })
  assert(Math.abs(green.light.candela * green.light.color[1] - 8) < 1e-12)
  assert.equal(radiance.panel({ ...source, luminance: [0, 0, 0] }).light.candela, 0)
  assert.throws(() => radiance.panel({ ...source, right: source.direction }))
  const traffic = { ...light, id: 'car' }
  const { lights, captureLights } = radiance.bindings([room.sun, light], [traffic])
  assert.deepEqual(captureLights, ['sun', 'south'])
  assert.deepEqual(lights, [room.sun, light, traffic])
  assert.throws(() => radiance.bindings([light], [light]), /Duplicate/)
  assert.throws(() => radiance.bindings([], [room.sun]), /stable/)
})

test('P0 G01 immutable motion rows update the world without rebuilding assets or mutating the fixed frame', () => {
  const f = frame()
  const p = lighting.projector()
  const policy = radiance.policy({ gi: true })
  try {
    const base = p.project(f, policy).scene.world
    const rows = base.instances.map((instance, i) =>
      i === 1 ? { ...instance, position: [21, 0, 1] as const } : instance,
    )
    const next = p.project(f, policy, { instances: rows })
    const stable = p.project(f, policy, { instances: rows.slice() })
    const reset = p.project(f, policy)
    assert.equal(next.scene.world.instances[1], rows[1])
    assert.equal(stable.scene.world, next.scene.world)
    assert.equal(next.scene.world.meshes, base.meshes)
    assert.equal(reset.scene.world.instances, base.instances)
    assert.deepEqual(reset.stats, { rebuilds: 1, programs: 1, revision: 3 })
  } finally {
    p.dispose()
  }
})

for (const compute of [false, true]) {
  test('P0 A/B/V restored after field transport on ' + (compute ? 'WGSL' : 'GLSL'), () => {
    const scene = room.lit('lab')
    const device = createRecordingDevice({ compute })
    const docs = [lighting.direct(), lighting.progressive(), lighting.virtualized()]
    const before = docs.map((doc) => render.hash(lighting.compose(scene, doc)))
    try {
      for (const gi of [false, true]) {
        const policy = radiance.policy({ gi, shadows: 1 })
        const merged = lighting.compose(scene, render.parse(render.serialize(policy)))
        const plan = render.compile(merged, device.capabilities)
        const code = (id: string) => {
          const row = plan.passes.find((p) => p.pass.id === id)!
          const linked = linkProgram(row, 0, plan, compute ? 'wgsl' : 'glsl')
          return linked.wgsl?.source.code ?? linked.glsl!.fragment.code
        }
        const direct = code('lighting.direct')
        assert.match(direct, /light_visibility/)
        assert.doesNotMatch(direct, /other\s*\+\s*sum/)
        assert.equal(
          plan.passes.some((p) => p.pass.id === 'probes.face0'),
          gi,
        )
        if (gi) {
          assert.match(code('probes.face0'), /capture_lights/)
          assert.match(code('lighting.ambient'), /lighting_support/)
        }
      }
      assert.deepEqual(
        docs.map((doc) => render.hash(lighting.compose(scene, doc))),
        before,
      )
    } finally {
      device.dispose()
    }
  })
}
