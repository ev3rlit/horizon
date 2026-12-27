// node --import tsx --test docs/features/graphics/v2/verification/composition.probe.mts
// CPU recording only. No shaders run and no generated pixels or times are evidence here.
import assert from 'node:assert/strict'
import test from 'node:test'
import { EngineFault } from '../../../../../packages/engine/src/result.ts'
import { camera } from '../../../../../examples/procedural-modeling/rally/camera.ts'
import { buildCar } from '../../../../../examples/procedural-modeling/rally/car.ts'
import { base } from '../../../../../examples/procedural-modeling/rally/parts.ts'
import { documentFor, studio } from '../../../../../examples/procedural-modeling/rally/scene.ts'
import { render } from '../../../../../packages/rendering/src/index.ts'
import { createRecordingDevice } from '../../../../../packages/rendering/src/backend.ts'
import {
  createRenderer,
  sceneHost,
  type ReflectionProbe,
} from '../../../../../packages/rendering/src/host/index.ts'
import {
  ambientOcclusion,
  colorGrading,
  probeHost,
  reflectionProbes,
  shadowHost,
  temporalResolve,
  toneMapping,
} from '../../../../../packages/rendering/src/features/index.ts'

const original = documentFor('studio')
const world = studio()(buildCar().artifact(), base, 'studio')
const box: ReflectionProbe = {
  id: 'studio',
  position: [3, 1.4, 2.8],
  minimum: [-5, 0, -5],
  maximum: [5, 4, 5],
}
const variant = render.define(
  'rallyStudy',
  original,
  ambientOcclusion(),
  reflectionProbes({ count: 1, size: 64, faces: 2, bounces: 2 }),
  render.remove('resolve.bilinear', 'feature'),
  temporalResolve(),
  render.remove('toneMapping.simple', 'feature'),
  colorGrading(),
  toneMapping(),
)

for (const compute of [false, true]) {
  const language = compute ? 'wgsl' : 'glsl'
  test(language + ' · adding two writers for the same stage is ambiguous', () => {
    const device = createRecordingDevice({ compute })
    try {
      for (const [addition, resource] of [
        [temporalResolve(), 'scene.resolved'],
        [toneMapping(), 'display.color'],
      ] as const) {
        const conflict = render.define('conflict', original, addition)
        const result = render.compileResult(conflict, device.capabilities)
        assert.ok(!result.ok)
        assert.equal(result.error.code, 'render.ambiguousOrder')
        assert.equal(result.error.context.resource, resource)
      }
    } finally {
      device.dispose()
    }
  })

  for (const mode of ['baseline', 'missingHost', 'noBox', 'oneBox'] as const) {
    test(language + ' · Rally 07 Bfront · ' + mode, async () => {
      const device = createRecordingDevice({ compute })
      const baseline = mode === 'baseline'
      const modules = [sceneHost(), shadowHost()]
      if (!baseline && mode !== 'missingHost') modules.push(probeHost())
      const renderer = createRenderer({ device, modules })
      try {
        const open = () =>
          renderer.view({
            id: 'rally',
            document: baseline ? original : variant,
            world: baseline || mode === 'noBox' ? world : { ...world, probes: [box] },
            camera: camera('Bfront'),
            size: [320, 180],
            jitter: !baseline,
          })
        if (mode === 'missingHost') {
          await assert.rejects(open, (error: unknown) => {
            assert.ok(error instanceof EngineFault)
            assert.equal(error.data.code, 'render.missingInput')
            assert.match(String(error.data.context.input), /^probes\./)
            return true
          })
          return
        }
        const view = await open()
        const faces = []
        for (let t = 0; t < 7; t++) {
          view.render({ time: t / 60, delta: 1 / 60 })
          faces.push(view.inspect().metrics['render.probes.faces'] ?? 0)
        }
        assert.deepEqual(faces, mode === 'oneBox' ? [2, 2, 2, 2, 2, 2, 0] : [0, 0, 0, 0, 0, 0, 0])
        const ran = view
          .inspect()
          .passes.filter((p) => p.state === 'ran')
          .map((p) => p.pass)
        const stages = baseline
          ? ['resolve.bilinear', 'toneMapping.simple']
          : ['temporal.accumulate', 'toneMapping']
        const order = ['glass.compose', ...stages, 'present.show']
        assert.deepEqual(
          ran.filter((id) => order.includes(id)),
          order,
        )
        assert.equal(ran.includes('lighting.occlusion'), !baseline)
        view.dispose()
      } finally {
        renderer.dispose()
        assert.deepEqual(device.live, [])
        device.dispose()
      }
    })
  }
}
