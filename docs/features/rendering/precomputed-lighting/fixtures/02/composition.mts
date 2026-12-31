// Design witness only. Uses public features and recording devices, no light cache or GPU.
import assert from 'node:assert/strict'
import { render, checkRenderConnection, type Document } from '@everlight/rendering'
import * as features from '@everlight/rendering/features'
import * as device from '@everlight/rendering/device'
import * as offline from '@everlight/rendering/offline'
import * as scan from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import * as room from '../../../../../../packages/rendering/tests/gpu/lighting.world.ts'

const sky = render.defineFeature({
  id: 'study.sky',
  category: 'sky',
  description: 'Fixed-frame sky without precomputation.',
  parameters: {},
  build: () => [
    render.module('study.gradient', {
      description: 'Horizon and zenith supplied by the host.',
      fills: 'sky.radiance',
      uniforms: {
        horizon: render.uniform('vec3f', render.input('study.horizon'), 'cd/m^2'),
        zenith: render.uniform('vec3f', render.input('study.zenith'), 'cd/m^2'),
      },
      code: 'fn sky_radiance(d: vec3f, roughness: f32) -> vec3f { return mix(u.horizon, u.zenith, max(d.y, 0.0)); }\n',
    }),
    render.module('study.integral', {
      description: 'Cosine integral of the same sky.',
      fills: 'sky.irradiance',
      uses: ['sky.radiance'],
      code: `fn sky_irradiance(normal: vec3f) -> vec3f {
   let h = sky_radiance(vec3f(1.0,0.0,0.0),0.0);
   let z = sky_radiance(vec3f(0.0,1.0,0.0),0.0);
   let t = acos(clamp(normal.y,-1.0,1.0));
   return 3.14159265*h+(z-h)*(0.66666667*(sin(t)+(3.14159265-t)*cos(t)));
  }
`,
    }),
  ],
})
const shadows = features.cascadedShadows({ count: 3, resolution: 1024 })
function matched(shot: 0 | 1, detail = false) {
  const { scene } = offline.captureFrame(scan.scanFrame(shot, { time: 7.68, travel: 0, detail }))
  return render.define(
    'study.matched',
    scene.document,
    render.remove(features.skyComposite().id, 'feature'),
    render.remove('atmosphere', 'feature'),
    render.remove(features.skySlots().id, 'feature'),
    sky(),
    shadows,
    features.skyBackground(),
  )
}
const common = render.compose(features.reflectionProbes({ faces: 1, irradiance: false }))
const withDiffuse = features.reflectionProbes({ faces: 1, irradiance: true })
const lab = render.define(
  'study.room',
  room.lit('study.base', shadows),
  render.remove(features.imageBasedLighting().id, 'feature'),
  sky(),
)
const inputs = [matched(0), matched(1), matched(1, true), lab]
for (const compute of [true, false]) {
  const recorder = device.createRecordingDevice({ compute })
  try {
    for (const input of inputs) {
      const before = render.serialize(input)
      const signature = (doc: Document) => {
        const restored = render.parse(render.serialize(doc))
        assert.equal(render.serialize(restored), render.serialize(doc))
        return render
          .compile(restored, recorder.capabilities)
          .modules.map((m) => [m.id, m.fills])
          .sort(([a], [b]) => String(a).localeCompare(String(b)))
      }
      const direct = signature(input)
      for (const name of ['sky.radiance', 'sky.irradiance', 'sun.visibility'])
        assert.equal(direct.filter(([, slot]) => slot === name).length, 1)
      const specular = render.define('study.specular', input, common)
      const both = render.define('study.both', specular, render.override(withDiffuse))
      const removed = render.define('study.removed', both, render.remove(withDiffuse.id, 'feature'))
      const restored = render.define('study.restored', removed, common)
      const spec = signature(specular)
      assert.deepEqual(
        signature(
          render.define(
            'study.expanded',
            input,
            features.reflectionProbes({ faces: 1, irradiance: false }),
          ),
        ),
        spec,
      )
      assert.ok(spec.some(([, slot]) => slot === 'environment.probes'))
      assert.ok(!spec.some(([, slot]) => slot === 'probe.irradiance'))
      assert.ok(signature(both).some(([, slot]) => slot === 'probe.irradiance'))
      assert.deepEqual(signature(removed), direct)
      assert.deepEqual(signature(restored), spec)
      assert.throws(
        () =>
          signature(
            render.define(
              'study.duplicate',
              both,
              render.defineFeature({
                id: 'study.illegal',
                category: 'lighting',
                description: 'Duplicate fixture.',
                parameters: {},
                build: () => [
                  render.module('study.conflict', {
                    description: 'Illegal duplicate provider.',
                    fills: 'probe.irradiance',
                    code: 'fn probe_irradiance(p: vec3f, n: vec3f) -> vec4f { return vec4f(0.0); }\n',
                  }),
                ],
              })(),
            ),
          ),
        /both fill the slot probe.irradiance/,
      )
      assert.equal(render.serialize(input), before)
    }
  } finally {
    recorder.dispose()
  }
}
const quantities = {
  m: 'distance',
  'm^2': 'secondMoment',
  lx: 'illuminance',
  'cd/m^2': 'luminance',
} as const
type Unit = keyof typeof quantities
const port = (unit: Unit) => ({
  id: 'sample',
  components: unit === 'm' || unit === 'm^2' ? ['value'] : ['r', 'g', 'b'],
  quantity: quantities[unit],
  domain: { space: { id: 'world', unit: 'm' }, axes: ['x', 'y', 'z'] },
  port: {
    direction: 'both',
    space: 'world',
    range: { unit, min: 0, max: 1e6 },
    clock: { kind: 'cadence', id: 'lighting', trigger: { kind: 'frequency', count: 60, window: 1 } },
  },
})
const accepts = (a: Unit, b = a) => checkRenderConnection(port(a), port(b)).ok
assert.ok(accepts('m'))
assert.ok(!accepts('m', 'm^2'))
assert.ok(!accepts('lx', 'cd/m^2'))
const length = port('m')
assert.equal(
  checkRenderConnection(length, { ...length, domain: { ...length.domain, axes: ['x', 'z'] } }).ok,
  false,
)
assert.equal(
  checkRenderConnection(length, {
    ...length,
    port: { ...length.port, range: { ...length.port.range, unit: 's' } },
  }).ok,
  false,
)
const missing = (['lx', 'cd/m^2', 'm^2'] as const).filter((u) => !accepts(u))
if (process.argv.includes('--require-units')) assert.deepEqual(missing, [])
console.log(
  'H1: 4 documents × 2 recording profiles. Composition, removal, restore, collision and canonical roundtrip checked. Missing identity units:',
  missing,
)
