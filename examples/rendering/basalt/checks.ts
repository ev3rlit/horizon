import { createRecordingDevice } from '@everlight/rendering/device'
import { layers } from './geometry'
import { coast, lens, survey, vantage } from './island'
import { basalt } from './scene'

const shots = {
  default: { view: 1, times: [0, 1 / 60], wind: [true, false], heightScale: [1, 0.65] },
  turn: {
    view: 1,
    times: [0, 0],
    wind: [true, true],
    heightScale: [1, 1],
    x: 0,
    z: 0,
    pitch: 0.027,
    yaw: [0, 0.04],
  },
  crossing: { view: 4, times: [5, 17], wind: [true, true], heightScale: [1, 1] },
} as const
const roots = (label: string) => label.split('#')[0].endsWith('Roots')

/** Record the live D22 graph and instance uploads. No image preload, shader execution or GPU timing. */
export async function observe(variant: string, profile: string, scope: string, example: string) {
  if (
    example !== 'basalt-reach' ||
    !Object.hasOwn(shots, variant) ||
    scope !== 'recording' ||
    !['wgsl-4k', 'glsl-4k'].includes(profile)
  )
    throw Error('Unknown basalt check')

  const input = { seed: coast.seed, preload: false, ...shots[variant as keyof typeof shots] }
  const frames = input.times.map((time, i) => {
    const shot = vantage(input.view, time)
    const pose =
      'yaw' in input ? { ...shot, x: input.x, z: input.z, pitch: input.pitch, yaw: input.yaw[i] } : shot
    return { pose, time, wind: input.wind[i], heightScale: input.heightScale[i] }
  })
  const size = [3840, 2160] as const
  const device = createRecordingDevice({ compute: profile === 'wgsl-4k' })
  const compute = device.capabilities.supports.includes('compute')
  const land = survey(input.seed)
  const scene = basalt(land)
  const renderer = scene.mount(device)
  const facts: { kind: string; id: string; value: unknown }[] = [
    { kind: 'recording', id: 'input', value: input },
    {
      kind: 'survey',
      id: 'survey',
      value: { rocks: land.rockCount, clumps: land.clumps, plumes: land.plumes },
    },
  ]
  let difference: string | null = null
  function check(ok: boolean, message: string) {
    if (!ok) difference ??= message
  }
  try {
    const start = frames[0]
    const view = await renderer.view({ ...scene.view, camera: lens(start.pose, land), size })
    check(
      land.rockCount === 497155 && land.clumps === 234716 && land.plumes === 1643012,
      'Island survey changed',
    )
    for (const [i, { pose, time, wind, heightScale }] of frames.entries()) {
      const camera = scene.cameraAt(pose, time, wind, heightScale)
      await view.update({ camera, jitter: false })
      device.clear()
      view.render({ time, delta: time - start.time, cut: i === 0 })
      const report = view.inspect()
      const ran = report.passes.filter((p) => p.state === 'ran').map((p) => p.pass)
      const writes = device.commands
        .filter((c) => c.kind === 'writeBuffer')
        .filter((c) => roots(c.buffer))
      const rootBytes = writes.reduce((n, c) => n + c.bytes, 0)
      const instances = scene.visible.count()
      const visibleBytes = layers.reduce((n, key) => n + scene.visible.read(key).byteLength, 0)
      const drawn = device.commands
        .filter((c) => c.kind === 'raster')
        .flatMap((c) => c.batches)
        .filter((b) => b.vertices.some(roots))
        .reduce((n, b) => n + (b.draw.kind === 'indexed' ? b.draw.instances : 0), 0)
      facts.push({
        kind: 'selection',
        id: 'frame-' + i,
        value: {
          position: camera.position,
          yaw: pose.yaw,
          instances,
          rootBytes,
          rootWrites: writes.length,
          visibleBytes,
        },
      })
      check(instances > 0 && drawn === instances, 'Draws differ from selected instances')
      check(
        report.renderSize.every((n, k) => n === size[k]),
        'Non-native render size',
      )
      check(
        device.commands.filter((c) => c.kind === 'submit').length === 1 &&
          report.execution.submitted === i + 1,
        'Expected one submission per frame',
      )
      check(ran.includes('mapIsland') === (i === 0), 'Unexpected static preload scheduling')
      for (const pass of [
        'visibleCells',
        'slope',
        'offshore',
        ...layers,
        'atmosphere',
        'develop',
        'display',
      ])
        check(ran.includes(pass), 'Missing pass ' + pass)
      if (i === 0) {
        check(
          writes.length === layers.length && rootBytes === visibleBytes,
          'Expected all four initial uploads',
        )
        continue
      }
      if (variant === 'default') check(writes.length === 0, 'Stationary selection lost reuse')
      if (variant === 'turn')
        check(rootBytes > 0 && rootBytes < visibleBytes, 'Expected a partial upload')
      if (variant === 'crossing')
        check(pose.z > start.pose.z && rootBytes > 0, 'Crossing did not move and refresh selection')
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
        expected: [
          'submitted',
          2,
          497155,
          1643012,
          variant === 'default' ? 'reuse' : variant === 'turn' ? 'partial' : 'crossing',
        ],
      },
      observed: { outcome: 'submitted', facts },
      difference,
    }
  } finally {
    renderer.dispose()
    device.dispose()
  }
}
