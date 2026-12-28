import { readFileSync } from 'node:fs'
import { createRecordingDevice } from '@everlight/rendering/device'
import { lens, vantage } from './camera'
import { bands, meadow } from './planting'
import { wilderness } from './wilderness'

// HUD viewpoints, plus two changes in ribbon reach from the same meadow camera.
const shots = {
  default: [1, 2],
  base: [1, 1],
  ground: [2, 2],
  forest: [3, 2],
  hills: [4, 2],
  aerial: [5, 2],
  flight: [6, 2],
  wildflowers: [7, 2],
  edge: [8, 2],
  leaves: [9, 2],
  extreme: [1, 8],
} as const

/** Run the live selection and render graph without loading browser images or executing shaders. */
export async function observe(variant: string, profile: string, scope: string, example: string) {
  if (
    example !== 'vast-wilderness' ||
    !Object.hasOwn(shots, variant) ||
    scope !== 'recording' ||
    !['wgsl-4k', 'glsl-4k'].includes(profile)
  )
    throw Error('Unknown wilderness check')

  const [number, reach] = shots[variant as keyof typeof shots]
  const size = [3840, 2160] as const
  const times = [0, 1 / 60]
  const input = {
    view: number,
    reach,
    seed: meadow.seed,
    wind: meadow.wind,
    sunlight: true,
    preload: false,
    times,
  }
  const binary = readFileSync(new URL('./skeleton.bin', import.meta.url))
  const skeleton = new Float32Array(binary.buffer, binary.byteOffset, binary.byteLength / 4)
  const device = createRecordingDevice({ compute: profile === 'wgsl-4k' })
  const compute = device.capabilities.supports.includes('compute')
  const scene = wilderness(skeleton, {
    reach,
    compute,
    heights: bands.filter((b) => b.from === 0).map((b) => b.height),
    sunlight: input.sunlight,
  })
  const { land, cells, fly } = scene
  const poseAt = (time: number) => (number === 6 ? fly(time) : vantage(number))
  const start = poseAt(0)
  cells.update(start)
  // The recording device never samples static textures or vertex data.
  const renderer = scene.mount(device, () => {})
  const facts: { kind: string; id: string; value: unknown }[] = [
    { kind: 'recording', id: 'input', value: input },
    { kind: 'survey', id: 'trees', value: scene.count },
  ]
  let difference: string | null = null
  function check(ok: boolean, message: string) {
    if (!ok) difference ??= message
  }
  try {
    const view = await renderer.view({ ...scene.view, camera: lens(start, land), size })
    check(scene.count === 101023, 'Tree survey changed')
    for (const [index, time] of times.entries()) {
      const pose = poseAt(time)
      const candidates = cells.update(pose)
      const camera = scene.cameraAt(pose, time, input.wind, input.sunlight)
      await view.update({ camera, jitter: false })
      device.clear()
      view.render({ time, delta: time, cut: index === 0 })
      const report = view.inspect()
      const ran = report.passes.filter((p) => p.state === 'ran').map((p) => p.pass)
      const writes = device.commands.filter((c) => c.kind === 'writeBuffer')
      const cellBytes = writes.reduce(
        (n, c) => n + (c.buffer.split('#')[0].endsWith('Cells') ? c.bytes : 0),
        0,
      )
      facts.push({
        kind: 'selection',
        id: 'frame-' + index,
        value: {
          candidates,
          visibleLeaves: cells.visibleLeaves(),
          cellBytes,
          position: camera.position,
        },
      })
      check(
        report.renderSize.every((n, i) => n === size[i]),
        'Non-native render size',
      )
      check(device.commands.filter((c) => c.kind === 'submit').length === 1, 'Expected one submission')
      check(ran.includes('sow') === (index === 0), 'Unexpected static preload scheduling')
      for (const pass of ['clipCells', 'ground.solid', 'crowns', 'prairie', 'develop', 'screen'])
        check(ran.includes(pass), 'Missing pass ' + pass)
      if (index === 0) {
        check(cellBytes > 0, 'No initial cell uploads')
        continue
      }
      if (number === 6) {
        check(pose.z > start.z && cellBytes > 0, 'Flight did not move and refresh selection')
      } else {
        check(!cellBytes && !ran.includes('illumination'), 'Stationary pose lost cell or sky reuse')
      }
      if (number === 3 || number === 9) {
        check(cells.visibleLeaves() > 0 && ran.includes('shoots'), 'No close leaves')
        check(ran.includes('poseLeaves') === compute, 'Unexpected leaf preparation path')
      }
      if (reach === 8) {
        check(ran.includes('screened') === compute, 'Unexpected screened path')
        check(ran.includes('filaments') === !compute, 'Unexpected direct path')
      }
      check(report.execution.submitted === 2, 'Expected two recorded frames')
      facts.push(
        { kind: 'recording', id: 'submitted', value: report.execution.submitted },
        { kind: 'recording', id: 'size', value: report.renderSize },
        { kind: 'recording', id: 'ran', value: ran },
      )
    }
    return {
      execution: {
        checkId: 'two-frames',
        profile: {
          backend: 'recording',
          language: device.language,
          compute,
          size,
          capabilities: compute ? 'recordingCapabilities' : 'drawingCapabilities',
        },
        input,
        expected: ['submitted', 2, 101023],
      },
      observed: { outcome: 'submitted', facts },
      difference,
    }
  } finally {
    renderer.dispose()
  }
}
