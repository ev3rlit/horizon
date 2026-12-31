import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { displayTrace } from '@everlight/rendering/device'
import { planting, type Cover } from './forest'
import { survey } from './basin'
import { copperbend } from './scene'
import { vista, type Pose } from './route'

export type Options = Partial<Cover> & {
  api: 'webgpu' | 'webgl2'
  h: 1080 | 2160
  seed?: number
  record?: boolean

  transfer?: 'pages' | 'full'
}

export async function mount(canvas: HTMLCanvasElement, options: Options) {
  const { h, api } = options
  canvas.width = (h * 16) / 9
  canvas.height = h
  const trace = displayTrace()
  type TimingObservation = Parameters<typeof trace.observe>[0]
  const raw: TimingObservation[] = []
  const config = {
    canvas,
    onTiming: (timing: TimingObservation) => {
      trace.observe(timing)
      if (options.record) raw.push(timing)
    },
    timingCapacity: 16,
  }
  const device = api === 'webgpu' ? await createWebGPUDevice(config) : await createWebGL2Device(config)
  let releaseScene: (() => void) | undefined
  const dispose = () => {
    trace.close()
    releaseScene?.()
    device.dispose()
  }
  try {
    const { specimens } = await import('./specimens')
    const scans = specimens()
    const land = survey(options.seed)
    const scene = copperbend(land, h, options.transfer, await scans)
    const { renderer, owner } = scene.mount(device)
    releaseScene = () => {
      renderer.dispose()
      owner.lose()
    }
    let boundary = 0
    const start = vista(land, 1)
    const cover: Cover = {
      grass: options.grass ?? planting.grass,
      farGrass: options.farGrass ?? planting.farGrass,
      detail: options.detail ?? planting.detail,
      surface: options.surface ?? planting.surface,
    }
    const view = await renderer.view({
      ...scene.view,
      camera: scene.cameraAt(start, 0, planting.density, cover),
      size: [canvas.width, h],
      jitter: false,
    })
    async function draw(
      pose: Pose,
      time: number,
      density = planting.density,
      delta = 0,
      cut = true,
      layers: Cover = cover,
      lensMode = 0,
    ) {
      const t = performance.now()
      const camera = scene.cameraAt(pose, time, density, layers, lensMode)
      const selected = performance.now() - t
      await view.update({ camera, jitter: false })
      // A standalone view owns its submission boundary. A grouped display
      // instead begins a shared boundary before prefill on all of its views.
      owner.begin(boundary++)
      view.render({ time, delta, cut })
      const report = view.inspect()
      const cpu = performance.now() - t
      const { frame, submission } = report
      const cost =
        submission === undefined ? undefined : trace.accept(frame, [{ submission, view: report.id }])
      const counts = scene.visible.totals()
      return {
        cpu,
        selected,
        cost,
        report,
        counts,
        trees: counts.crowns + counts.boughs + counts.moments,
        terrain: scene.visible.data.valley.length / 4,
        total: land.population,
      }
    }
    return { dispose, land, draw, device, trace, owner, raw }
  } catch (e) {
    dispose()
    throw e
  }
}
