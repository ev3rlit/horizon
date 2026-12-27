/** Clocked playback checks. Times are browser dispatch times, never compositor or display latency. */
import { open, type Backend } from '../../packages/rendering/tests/gpu/temporal.kit'
import { portrait, photograph } from '../../packages/rendering/tests/gpu/camera.world'
import { exposureOf, type RenderWorld } from '../../packages/rendering/src/host'
import { cinematicOutput } from '../../packages/rendering/src/integration/cinematic'
import { presentation, type Frame } from '../../packages/engine/src/cinematic/render'
import { tracking } from './tracking'
import { get, request, settings } from './fixture'
import { cameraFor, worldAt } from './stage'
import { digest } from '../../packages/engine/src/cinematic/data'

function plates(frame: number, tick: number): RenderWorld {
  const w = worldAt(tick)
  if (frame < 1900 || frame > 2000) return w
  return {
    ...w,
    instances: [
      ...w.instances,
      { id: 'back', mesh: 'box', surface: 'blue', position: [3.2, 1, 0], scale: [2.8, 2, 0.1] },
      {
        id: 'cover',
        mesh: 'box',
        surface: 'red',
        position: [frame < 1968 ? 2.4 : 6, 1, 2],
        scale: [1.4, 1.3, 0.1],
      },
    ],
  }
}
export async function playback(api: Backend) {
  const { view, close } = await open(api)
  const slots = [1068, 1956, 2580, 2856]
  const build = async () => {
    const v = await view({
      document: photograph(),
      world: worldAt(0),
      camera: portrait,
      size: [232, 100],
      frames: 1,
    })
    const config = settings(v.id, 'play')
    const output = cinematicOutput<Frame>(v, config.scope, (f) => ({
      world: plates(f.candidate.trace.frame, f.candidate.trace.tick),
      camera: cameraFor(f.pose),
      producerUs: Math.round((f.candidate.trace.tick * 1e6) / 60),
    }))
    const player = get(presentation(tracking, config, output))
    let seq = 0
    return {
      async show(frame: number, cold: boolean) {
        const r = get(
          await player.present({
            ...request(frame, ++seq, 'live', cold ? 'seek' : 'advance'),
            aspect: 2.32,
          }),
        )
        const rgb = await v.capture('scene.resolved')
        const luminance = new Float32Array(rgb.width * rgb.height)
        const k = exposureOf(portrait)
        for (let j = 0, i = 0; i < luminance.length; i++, j += rgb.channels) {
          luminance[i] = k * (0.2126 * rgb.data[j] + 0.7152 * rgb.data[j + 1] + 0.0722 * rgb.data[j + 2])
        }
        const ids = new Uint8Array(luminance.length)
        if (frame >= 1967 && frame <= 1970) {
          const albedo = await v.capture('gbuffer.albedo')
          for (let j = 0, i = 0; i < ids.length; i++, j += albedo.channels) {
            const a = albedo.data[j],
              b = albedo.data[j + 2]
            ids[i] = a > 2 * b ? 1 : b > 2 * a ? 2 : 0
          }
        }
        return { receipt: r.receipt, ids, luminance }
      },
      dispose() {
        player.dispose()
        output.dispose()
        v.dispose()
      },
    }
  }
  try {
    const main = await build(),
      ref = await build()
    const windows = []
    const probes = []
    let mask: number[] = []
    for (const start of slots) {
      const frames = []
      const before = performance.now()
      for (let i = 0; i <= 24; i++) {
        const frame = start + i
        const delay = before + (i * 1000) / 24 - performance.now()
        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
        const dispatch = performance.now() - before
        const row = await main.show(frame, i === 0)
        if (frame === 1967)
          mask = Array.from(row.ids.keys()).filter((k) => row.ids[k] === 1 && k % 232 > 132)
        if (frame >= 1968 && frame <= 1970) {
          const fresh = await ref.show(frame, true)
          const exposed = mask.filter((k) => row.ids[k] === 2 && fresh.ids[k] === 2)
          const diff = exposed
            .map((k) => Math.abs(row.luminance[k] - fresh.luminance[k]))
            .sort((a, b) => a - b)
          if (!diff.length) throw Error('empty exposure')
          probes.push({
            frame,
            covered: mask.length,
            exposed: diff.length,
            p95: diff[Math.ceil(0.95 * diff.length) - 1],
            max: diff.at(-1),
          })
        }
        frames.push({
          frame,
          dispatch,
          cut: row.receipt.cut,
          submission: row.receipt.submission,
          hash: digest(new Uint8Array(row.luminance.buffer)),
        })
      }
      windows.push({ start, frames })
    }
    main.dispose()
    ref.dispose()
    return { api, windows, probes }
  } finally {
    close()
  }
}
Object.assign(globalThis, { playback })
