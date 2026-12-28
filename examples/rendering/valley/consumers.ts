import { render } from '@everlight/rendering'
import type { Device } from '@everlight/rendering/device'
import {
  cascadedShadows,
  farSurface,
  probeHost,
  reflectionProbes,
  shadowHost,
  shadowMask,
} from '@everlight/rendering/features'
import {
  bindFarScene,
  createRenderer,
  farSpace,
  sceneHost,
  withFarScene,
  type Instance,
  type RenderWorld,
} from '@everlight/rendering/host'
import { camera, foundation, world } from './frame'
import { comparison } from './comparison'
import { placement, valleyPolicy } from './input'

/** Additional opaque occluders behind the main camera. The light envelope and one cube
 * capture select independently. The main view still uses the full comparison renderer. */
export async function openValleyConsumers(device: Device, size: readonly [number, number]) {
  const source = { key: 'quarry', revision: 1, manifest: 'quarry.4083' }
  const rows: Instance[] = []
  // Cell (0,0) at the centre of the procedural world, behind the main view down -Z.
  const first = valleyPolicy.perCell * (valleyPolicy.side / 2) * (valleyPolicy.side + 1)
  for (let i = 0; i < valleyPolicy.perCell; i++) {
    const p = placement(first + i)
    if (p.z <= camera.position[2] + 4) continue
    rows.push({
      id: String(p.id),
      mesh: 'stone',
      surface: 'stone',
      position: [p.x, p.y, p.z],
      scale: p.radius,
    })
  }
  const { roots, leaves } = farSpace.partition(rows, {
    cellM: valleyPolicy.cell,
    maxLeaf: 8,
    radius: () => 3,
    candidates: (_id, _bounds, _children, leaf) =>
      leaf ? [{ form: 'original', pages: [], errorM: 0, areaDelta: 0, lightDelta: 0 }] : [],
  })
  const header = render.define(
    'receivers',
    foundation(),
    cascadedShadows({ distance: 128, resolution: 512, count: 2 }),
    shadowMask(),
    reflectionProbes({ count: 1, size: 64, faces: 6, distance: 12 }),
  )
  const consumer = farSurface.auxiliaryConsumers(
    header,
    [
      {
        owner: 'quarry',
        source,
        roots,
        pages: new Map(),
        policy: { errorPx: 0.75, maxCoverDelta: 0.02, maxLightDelta: 0.03 },
      },
    ],
    ['shadow', 'probe'],
  )
  const probe = [0, 1, 12] as const
  const input: RenderWorld = {
    ...world,
    probes: [{ id: 'river', position: probe, minimum: [-16, -8, -8], maximum: [16, 8, 16] }],
  }
  const cuts = consumer.prepare(
    {
      seq: 2,
      deviceGeneration: 1,
      time: 0,
      delta: 0,
      publication: {
        world: input.id,
        lineage: input.id,
        snapshot: '2',
        sources: [source],
        stamp: {
          scope: { id: input.id, generation: 1 },
          clock: 'display',
          at: 0,
          source: [source.key],
          revision: 2,
        },
      },
      eyes: [
        farSurface.casterEye('sun', [0, 0, 0], 80, [-0.36, 0.8, 0.48], 100, 512),
        farSurface.probeEye('river', probe, 12, 32),
      ],
    },
    input,
    () => undefined,
    (draw) => leaves.get(draw.node)!,
  )
  const inputs = comparison(camera, 'standard', 0, true)
  const document = withFarScene(consumer.document, inputs)
  const binding = bindFarScene(device, document, inputs)
  const renderer = createRenderer({
    device,
    execution: inputs.execution,
    modules: [sceneHost(), probeHost(), shadowHost(), binding.module],
  })
  const dispose = () => {
    renderer.dispose()
    binding.dispose()
  }
  try {
    const view = await renderer.view({ id: 'main', world: cuts.world, camera, document, size })
    const report = binding.render([view], cuts.world, 0, 0, true, [camera], size)
    const passes = view.inspect().passes
    if (passes.some((p) => p.pass.startsWith('shadow.') && p.state === 'ran')) cuts.accept('sun')
    if (passes.some((p) => p.pass.startsWith('probes.face') && p.state === 'ran')) cuts.accept('river')
    return { view, report, choices: cuts.choices, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}
