/** Isolated controls. These captures never run in a timed page or change a baseline setting. */
import { open, type Backend } from '../../../packages/rendering/tests/gpu/temporal.kit'
import { portrait, photograph } from '../../../packages/rendering/tests/gpu/camera.world'
import { exposureOf, type RenderWorld } from '../../../packages/rendering/src/host'
import { cinematicOutput } from '../../../packages/rendering/src/integration/cinematic'
import { presentation, type Frame } from '../../../packages/engine/src/cinematic/render'
import { tracking } from '../../../tests/cinematic/tracking'
import { get, request, settings } from '../../../tests/cinematic/fixture'
import { cameraFor, worldAt } from '../../../tests/cinematic/stage'
import limits from '../../../docs/features/cinematic-engine/fixtures/02/budget.json' with { type: 'json' }

const [width, height] = limits.size
const area = width * height

// The same two plates and mask as the 03 playback probe, now at the budget resolution.
function stage(frame: number, tick: number): RenderWorld {
  const scene = worldAt(tick)
  if (frame < 1900 || frame > 2000) return scene
  return {
    ...scene,
    instances: [
      ...scene.instances,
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
async function hash(data: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join('')
}
async function examine(api: Backend) {
  const { device, view, close } = await open(api)
  if (device.capabilities.backend !== api) throw Error('backend')
  async function build(mode: 'play' | 'preview', disableJitter = false) {
    const v = await view({
      document: photograph(),
      world: worldAt(0),
      camera: portrait,
      size: [width, height],
      frames: 1,
    })
    if (disableJitter) await v.update({ jitter: false })
    const config = settings(v.id, mode)
    const output = cinematicOutput<Frame>(v, config.scope, (f) => ({
      world: stage(f.candidate.trace.frame, f.candidate.trace.tick),
      camera: cameraFor(f.pose),
      producerUs: Math.round((f.candidate.trace.tick * 1e6) / 60),
    }))
    const player = get(presentation(tracking, config, output))
    let serial = 0
    return {
      async show(frame: number, seek: boolean) {
        const row = get(
          await player.present({
            ...request(frame, ++serial, mode === 'play' ? 'live' : 'take', seek ? 'seek' : 'advance'),
            aspect: width / height,
          }),
        )
        const { receipt, trace, quality } = row
        if (
          !('frame' in receipt) ||
          typeof receipt.frame !== 'number' ||
          trace.frame !== frame ||
          trace.tick !== Math.floor((frame * 5) / 2) ||
          trace.revision !== 7 ||
          quality !== 'exact' ||
          receipt.sequence !== serial ||
          receipt.cut !== (seek || frame === 1080)
        )
          throw Error('quality receipt ' + frame)
        return {
          frame,
          sample: receipt.frame,
          submission: receipt.submission,
          cut: receipt.cut,
          tick: trace.tick,
        }
      },
      async pixels() {
        const p = await v.capture('display.color')
        const rgb = new Uint8Array(area * 3)
        for (let i = 0, k = 0; i < p.data.length; i += p.channels)
          for (let c = 0; c < 3; c++) rgb[k++] = Math.round(255 * p.data[i + c])
        return hash(rgb)
      },
      async luminance() {
        const p = await v.capture('scene.resolved')
        if (p.width !== width || p.height !== height) throw Error('linear dimensions')
        const out = new Float32Array(area)
        const k = exposureOf(portrait)
        for (let i = 0, j = 0; i < area; i++, j += p.channels)
          out[i] = k * (0.2126 * p.data[j] + 0.7152 * p.data[j + 1] + 0.0722 * p.data[j + 2])
        return out
      },
      async mask() {
        const p = await v.capture('gbuffer.albedo')
        const ids = new Uint8Array(area)
        for (let i = 0, j = 0; i < area; i++, j += p.channels) {
          const a = p.data[j],
            b = p.data[j + 2]
          ids[i] = a > 2 * b ? 1 : b > 2 * a ? 2 : 0
        }
        return ids
      },
      dispose() {
        player.dispose()
        output.dispose()
        v.dispose()
      },
    }
  }
  async function windowAt(edge: 1080 | 1968) {
    const live = await build('play'),
      control = await build('play')
    try {
      // 17 preceding samples reproduce the warmed baseline phase. A second
      // independent view starts with one preceding sample, then seeks to the edge.
      for (let f = edge - 17; f < edge; f++) await live.show(f, f === edge - 17)
      await control.show(edge - 1, true)
      const exposed = edge === 1968
      const mask = exposed ? await live.mask() : undefined
      const results = []
      for (let frame = edge; frame < edge + 3; frame++) {
        const actual = await live.show(frame, false)
        const fresh = await control.show(frame, exposed || frame === edge)
        if (actual.sample % 8 !== fresh.sample % 8 || actual.sample % 8 !== (121 + frame) % 8)
          throw Error('projection phase')
        const a = await live.luminance(),
          b = await control.luminance()
        const before = mask
        const after = exposed ? await live.mask() : undefined
        const direct = exposed ? await control.mask() : undefined
        const errors = new Float32Array(area)
        const revealed: number[] = []
        let n = 0,
          covered = 0,
          first
        for (let k = 0; k < area; k++) {
          if (before && after && direct) {
            if (before[k] !== 1 || k % width <= (width * 132) / 232) continue
            covered++
            if (after[k] !== 2 || direct[k] !== 2) continue
            revealed.push(k, a[k], b[k])
          }
          const delta = Math.abs(a[k] - b[k])
          if (!Number.isFinite(delta)) throw Error('nonfinite luminance')
          errors[n++] = delta
          if (delta && !first)
            first = { x: k % width, y: Math.floor(k / width), actual: a[k], reference: b[k] }
        }
        if (!n) throw Error('no shared pixels')
        const sorted = errors.subarray(0, n).sort()
        results.push({
          actual,
          fresh,
          n,
          covered,
          first,
          p95: sorted[Math.ceil(n * 0.95) - 1],
          max: sorted[n - 1],
          a: await hash(new Uint8Array(a.buffer)),
          b: await hash(new Uint8Array(b.buffer)),
          revealed,
        })
      }
      return results
    } finally {
      live.dispose()
      control.dispose()
    }
  }
  async function constant(disableJitter: boolean) {
    const rig = await build('preview', disableJitter)
    try {
      const rows = []
      for (let i = 0; i < 8; i++) {
        const sample = await rig.show(2592, true)
        rows.push({ ...sample, pixels: await rig.pixels() })
      }
      return rows
    } finally {
      rig.dispose()
    }
  }
  try {
    const cut = await windowAt(1080),
      reveal = await windowAt(1968)
    return {
      api,
      size: [width, height],
      plan: tracking.digest,
      cut,
      reveal,
      defaultProjection: await constant(false),
      noJitter: await constant(true),
    }
  } finally {
    close()
  }
}
Object.assign(globalThis, { examine })
