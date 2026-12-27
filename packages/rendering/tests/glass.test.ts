import assert from 'node:assert/strict'
import test from 'node:test'
import { glassParameters } from '../src/features'
import { sceneHost } from '../src/host'
import { codeOf, run, setup } from './host-kit'
import { glassScene } from './gpu/glass.scene'

test('Clear glass has separate coverage, transmittance, relative index and absorption', () => {
  const good = { transmission: 0.92, thickness: 0.004, absorption: [14, 5, 3] as const }
  assert.deepEqual(glassParameters(good), [0.92, 0.004, 1.5, 0, 14, 5, 3, 0])
  for (const change of [
    { transmission: 1.01 },
    { thickness: -1 },
    { ior: 0.9 },
    { ior: Infinity },
    { absorption: [-1, 1, 1] as const },
  ]) {
    assert.throws(() => glassParameters({ ...good, ...change }), codeOf('render.glassParameters'))
  }
})

for (const compute of [false, true])
  for (const inspect of [false, true]) {
    test(
      'Glass uses separate depths and a new scene colour on ' +
        (compute ? 'WebGPU' : 'WebGL 2') +
        ' inspection=' +
        inspect,
      async () => {
        const kit = setup({ modules: [sceneHost()], recording: { compute } })
        try {
          const view = await kit.view({ ...glassScene(inspect) })
          run(view)
          const peels = kit.all('raster').filter((item) => item.label.startsWith('glass.peel'))
          assert.equal(peels.length, inspect ? 5 : 4)
          for (const [i, pass] of peels.entries()) {
            assert.equal(pass.depth?.clear, 0)
            assert.ok(pass.batches.length > 0)
            if (i > 0) {
              assert.notEqual(pass.depth?.texture, peels[i - 1].depth?.texture)
              assert.ok(
                pass.batches[0].bindings.some(
                  (item) => item.kind === 'texture' && item.texture === peels[i - 1].depth?.texture,
                ),
              )
            }
          }
          const order = view.plan.passes.map((p) => p.pass.id)
          assert.ok(order.indexOf('geometry.emission') < order.indexOf('glass.compose'))
          assert.ok(order.indexOf('glass.compose') < order.indexOf('resolve.bilinear'))
          assert.equal(
            view.plan.resources.some((item) => item.resource.id === 'glass.inspection'),
            inspect,
          )
          assert.equal(view.plan.resources.find((item) => item.resource.id === 'scene.color')?.copies, 2)
        } finally {
          kit.renderer.dispose()
        }
      },
    )
  }

test('Saved glass samples include valid render order, tie IDs and the overflow owner', async () => {
  const { verifyGlassSamples } = await import('./gpu/glass.scene')
  const probes = [0.5, 0.5, 0.51, 0.42, 0.4, 0, 0].map((v, column) => ({
    column,
    rgb: [v, v, v],
    first: [2, 5, 9, 11, 0, 17, 20][column],
    count: [2, 2, 2, 1, 0, 1, 5][column],
    issue: column === 5 ? 1 : column === 6 ? 2 : 0,
    offender: column === 5 ? 18 : column === 6 ? 24 : 0,
  }))
  verifyGlassSamples(probes)
  assert.throws(() => verifyGlassSamples(probes.slice(0, -1)), /Missing/)
  for (const [i, row] of probes.entries()) {
    const copy = probes.slice()
    copy[i] = { ...row, rgb: i < 5 ? [0, 0, 0] : row.rgb, offender: i >= 5 ? row.first : 0 }
    assert.throws(() => verifyGlassSamples(copy), /probe failed/)
  }
})
