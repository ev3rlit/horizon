import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import { atmosphere, skyComposite, skySlots } from '@everlight/rendering/features'
import * as lighting from '@everlight/rendering/lighting'
import * as radiance from '@everlight/rendering/radiance'
import { linkProgram } from '../../src/shader'
import * as room from '../gpu/lighting.world'

const city = room.lit('air', skySlots(), atmosphere(), skyComposite())
test('P2 reject an absent source boundary or a missing aerial composite', () => {
  const policy = radiance.policy({ atmosphere: 'source' })
  for (const scene of [room.lit('empty'), room.lit('noFinalAir', skySlots(), atmosphere())]) {
    assert.throws(() => lighting.compose(scene, policy), /sky boundary/)
  }
})
for (const compute of [false, true]) {
  test('P2 one boundary, one aerial composite and one surface sky integral, compute=' + compute, () => {
    const device = createRecordingDevice({ compute })
    try {
      const original = render.hash(city)
      for (const gi of [false, true]) {
        const policy = radiance.policy({ gi, atmosphere: 'source' })
        const doc = lighting.compose(city, policy)
        const plan = render.compile(render.parse(render.serialize(doc)), device.capabilities)
        const count = (id: string) => plan.passes.filter((p) => p.pass.id === id).length
        assert.equal(count('sky.composite'), 1)
        assert.equal(count('sky.background'), 0)
        assert.equal(count('lighting.sky'), 1)
        assert(!doc.features.some((f) => f.id === lighting.gradient.id))
        const code = (id: string) => {
          const row = plan.passes.find((p) => p.pass.id === id)!
          const linked = linkProgram(row, 0, plan, compute ? 'wgsl' : 'glsl')
          return linked.wgsl?.source.code ?? linked.glsl!.fragment.code
        }
        assert.match(code('sky.composite'), /atmosphere_aerial/)
        assert.match(code('lighting.ambient'), /sky_irradiance/)
        if (gi) assert.match(code('probes.face0'), /sky_irradiance/)
      }
      const gradient = lighting.compose(city, radiance.policy())
      assert(!gradient.features.some((f) => f.id === atmosphere.id || f.id === skyComposite.id))
      assert(gradient.features.some((f) => f.id === lighting.gradient.id))
      assert.equal(render.hash(city), original)
    } finally {
      device.dispose()
    }
  })
}
