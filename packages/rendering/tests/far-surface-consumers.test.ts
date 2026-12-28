import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice } from '../src/device/recording'
import {
  geometry,
  cascadedShadows,
  shadowMask,
  shadowHost,
  reflectionProbes,
  probeHost,
} from '../src/features'
import {
  createRenderer,
  sceneHost,
  type Request,
  type FarDirectory,
  type RenderWorld,
  type Instance,
} from '../src/host'
import { auxiliaryConsumers, casterEye, probeEye } from '../src/far/surface'
import { lit, sphereCamera, sphereWorld, testSky } from './gpu/lighting.world'
import { spaceProjection } from '../src/far/space/hierarchy'

const document = lit(
  'auxiliary',
  testSky,
  geometry(),
  cascadedShadows({ count: 2, resolution: 512 }),
  shadowMask(),
  reflectionProbes({ faces: 6, count: 1, size: 64, distance: 4 }),
)
const source = { key: 'roadside', manifest: 'road.v2', revision: 2 }
const dir: FarDirectory = {
  owner: 'ridge',
  source,
  policy: { errorPx: 0.75, maxCoverDelta: 0.02, maxLightDelta: 0.03, proxy: true },
  pages: new Map(),
  roots: [
    ['arch', -3],
    ['rear', 12],
  ].map(([id, z]) => ({
    id: String(id),
    center: [0, 0, Number(z)],
    radius: 0.5,
    count: 1,
    candidates: [
      { form: 'proxy', pages: [], errorM: 0.02, areaDelta: 0, lightDelta: 0, cost: 1 },
      { form: 'original', pages: [], errorM: 0, areaDelta: 0, lightDelta: 0, cost: 5 },
    ],
  })),
}
const world: RenderWorld = {
  ...sphereWorld(),
  probes: [{ id: 'water', position: [0, 0, 0], minimum: [-3, -3, -3], maximum: [3, 3, 3] }],
}
const request: Request = {
  seq: 2,
  deviceGeneration: 1,
  time: 0,
  delta: 0,
  publication: {
    world: world.id,
    lineage: 'test',
    snapshot: '2',
    sources: [source],
    stamp: {
      scope: { id: world.id, generation: 1 },
      clock: 'display',
      at: 0,
      source: [source.key],
      revision: 2,
    },
  },
  eyes: [casterEye('sun', [0, 0, 0], 4, [0, 0, 1], 20, 512), probeEye('water', [0, 0, 0], 4, 32)],
}
const emit = (draw: { node: string }): Instance[] => [
  { id: draw.node, mesh: 'ball', surface: '0,0', position: [0, 0, draw.node === 'arch' ? -3 : 12] },
]
for (const compute of [true, false])
  test(
    'T9: independent offscreen caster and reflection proxy cuts reach only their own raster passes ' +
      compute,
    async () => {
      const target = auxiliaryConsumers(document, [dir], ['shadow', 'probe'])
      const projection = spaceProjection({ camera: sphereCamera, size: [1920, 1080] })
      assert.equal(projection(dir.roots[1]).visible, false)
      const result = target.prepare(request, world, () => undefined, emit)
      const [shadow, probe] = result.choices
      assert.deepEqual(
        shadow.draws.map((d) => [d.node, d.form]),
        [
          ['arch', 'original'],
          ['rear', 'original'],
        ],
      )
      assert.deepEqual(
        probe.draws.map((d) => [d.node, d.form]),
        [['arch', 'proxy']],
      )
      assert.deepEqual(
        result.world.instances.slice(world.instances.length).map((r) => r.castShadow),
        [true, true, false],
      )
      assert.equal(document.materials.length, 1)
      const device = createRecordingDevice({ compute })
      const renderer = createRenderer({ device, modules: [sceneHost(), shadowHost(), probeHost()] })
      try {
        const view = await renderer.view({
          id: 'main',
          size: [1920, 1080],
          document: target.document,
          world: result.world,
          camera: sphereCamera,
        })
        view.render({ time: 0, delta: 0, cut: true })
        const recipients = new Set<string>()
        for (const pass of view.plan.passes) {
          const names = pass.programs.map((p) => p.material).filter((p) => p?.startsWith('aux.'))
          for (const id of names) {
            const role = id!.split('.')[1]
            assert.equal(pass.feature, role === 'probe' ? 'lighting.probes' : 'shadow.cascaded')
            assert.ok(pass.programs.some((p) => p.material === 'standard'))
            const work = device.commands.find((c) => c.kind === 'raster' && c.label === pass.pass.id)
            if (work?.kind === 'raster' && work.batches.length) {
              assert.equal(work.batches.length, 2, pass.pass.id)
              const [standard, extra] = work.batches.map((b) => b.draw)
              assert.ok(standard.kind === 'indirect' && extra.kind === 'indirect')
              assert.ok(standard.count > 0 && extra.count > 0 && standard.first !== extra.first)
              recipients.add(role)
            }
          }
        }
        assert.deepEqual(recipients, new Set(['probe', 'shadow']))
        result.accept('sun')
        result.accept('water')
        assert.throws(() => result.accept('unknown'))
      } finally {
        renderer.dispose()
        const leaked = device.live
        device.dispose()
        assert.deepEqual(leaked, [])
      }
    },
  )

test('T9: missing proxy resources, duplicate eyes, mismatched publication and empty replacements fail closed', () => {
  const target = auxiliaryConsumers(document, [dir], ['shadow', 'probe'])
  const prepare = (req: Request, rows: Instance[]) =>
    target.prepare(
      req,
      world,
      () => undefined,
      () => rows,
    )
  assert.throws(() => prepare({ ...request, eyes: [request.eyes[0], request.eyes[0]] }, []))
  assert.throws(() => prepare({ ...request, publication: { ...request.publication, world: 'new' } }, []))
  assert.throws(() =>
    prepare({ ...request, eyes: [request.eyes[0], { ...request.eyes[1], camera: sphereCamera }] }, []),
  )
  assert.throws(() => prepare(request, []))
  assert.throws(() => prepare(request, [{ ...emit({ node: 'x' })[0], mesh: 'lost' }]))
  assert.throws(() => auxiliaryConsumers(lit('main'), [dir], ['shadow']))
})
