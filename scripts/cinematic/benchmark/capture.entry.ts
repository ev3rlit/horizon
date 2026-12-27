/** Four exact exposures and a separately identified, co-located depth/object pass. */
import { photograph, portrait } from '../../../packages/rendering/tests/gpu/camera.world'
import {
  createRenderer,
  exposureOf,
  sceneHost,
  type RenderWorld,
} from '../../../packages/rendering/src/host'
import { evaluate, perspective } from '../../../packages/engine/src/camera/index'
import { pin } from '../../../packages/engine/src/observation/index'
import { render, lensDelta, type OutputJob } from '../../../packages/cinematic-production/src/render'
import { plan, get, request, settings } from '../../../tests/cinematic/fixture'
import { cameraFor, worldAt } from '../../../tests/cinematic/stage'
import { instrument, now, usage } from './instrument'
import { monitor } from './play.entry'
import type { Meta } from '../measure'

function tagged(world: RenderWorld): RenderWorld {
  if (world.instances.length > 63) throw Error('object id range')
  const surfaces = world.instances.map((_, i) => {
    const n = i + 1
    return {
      id: 'obj' + n,
      program: 'standard',
      baseColor: [(n & 3) / 3, ((n >> 2) & 3) / 3, ((n >> 4) & 3) / 3, 1] as const,
      metallic: 0,
      roughness: 0.8,
    }
  })
  return {
    ...world,
    id: 'objects',
    surfaces,
    instances: world.instances.map((instance, i) => ({ ...instance, surface: surfaces[i].id })),
  }
}
async function prepare(job: OutputJob) {
  const { canvas, emit, report } = monitor()
  const meter = await instrument(job.api as Meta['api'], canvas, emit),
    device = meter.device
  if (device.capabilities.backend !== job.api) throw Error('wrong backend')
  const renderer = createRenderer({ device, modules: [sceneHost()] })
  const common = {
    document: photograph(),
    camera: portrait,
    size: [job.width, job.height] as const,
    retain: true,
  }
  const main = await renderer.view({ ...common, id: 'main', world: worldAt(0) })
  const labels = await renderer.view({ ...common, id: 'objects', world: tagged(worldAt(0)) })
  const config = settings(main.id, 'master')
  const objects = worldAt(0).instances.map((o) => o.id)
  const count = job.width * job.height
  const warm: number[] = []
  const rows: unknown[] = []
  const shots: number[] = []
  async function expose(time: number, frame: number, aux = false) {
    const f = time * 24
    const {
      section,
      definition: { body },
      rig,
    } = get(plan.inspect(f))
    const o = get(pin(request(f, frame, 'take').observation, config.grant))
    try {
      const subject = (o.values[rig.target] as Record<string, readonly [number, number, number]>)[
        rig.anchor
      ]
      if (!('verticalRad' in body)) throw Error('expected perspective')
      const lens = perspective(body.verticalRad + (lensDelta(frame, [2568, 2616], 4) * Math.PI) / 180)
      const sample = get(
        evaluate(
          { ...body, lens },
          { target: subject, generation: o.generation, space: { boxes: [] } },
          {
            seq: frame,
            dt: 0,
            aspect: job.width / job.height,
            progress: (f - section.span[0]) / (section.span[1] - section.span[0]),
          },
        ),
      )
      const view = aux ? labels : main
      const world = worldAt(o.at)
      await view.update({ camera: cameraFor(sample.display), world: aux ? tagged(world) : world })
      view.render({ time, delta: 0, cut: true })
      meter.recordTransfers()
      return lens.nearM
    } finally {
      o.release()
    }
  }
  async function warmup(checkpoint: number, first: number) {
    for (let f = checkpoint; f < first; f++) {
      await expose(f / 24, f)
      warm.push(f)
    }
    await device.idle()
  }
  async function draw(frame: number, key: string) {
    const start = now()
    shots.length = 0
    let failure: unknown
    const result = await render(job, frame, {
      authorize: config.grant.valid,
      audio(from, to) {
        const pcm = new Int16Array((to - from) * 2)
        pcm[0] = frame + 1
        pcm[pcm.length - 1] = -frame - 1
        return pcm
      },
      async sample(time) {
        try {
          await expose(time, frame)
          const { channels, data } = await main.capture('scene.resolved')
          emit('note', {
            bytes: data.byteLength,
            from: frame,
            format: 'decoded',
            channel: 'scene.resolved',
          })
          const linear = new Float32Array(count * 3),
            gain = exposureOf(portrait)
          for (let i = 0, k = 0; i < data.length; i += channels)
            for (let c = 0; c < 3; c++) linear[k++] = data[i + c] * gain
          shots.push(time)
          return linear
        } catch (e) {
          failure = e
          throw e
        }
      },
      async center(time) {
        try {
          const near = await expose(time, frame, true)
          const z = await labels.capture('scene.depth')
          const tags = await labels.capture('gbuffer.albedo')
          emit('note', {
            bytes: z.data.byteLength + tags.data.byteLength,
            from: frame,
            format: 'decoded',
            channel: 'depth+albedo',
          })
          const depth = new Float32Array(count),
            ids = new Uint32Array(count)
          for (let i = 0; i < count; i++) {
            const value = z.data[i]
            if (value === 0) continue
            depth[i] = near / value
            const at = i * tags.channels
            const id =
              Math.round(tags.data[at] * 3) +
              4 * Math.round(tags.data[at + 1] * 3) +
              16 * Math.round(tags.data[at + 2] * 3)
            if (!id || id > objects.length)
              throw Error('object id ' + id + ' at ' + i + ' ' + tags.data.slice(at, at + 3))
            ids[i] = id
          }
          return { depth, ids }
        } catch (e) {
          failure = e
          throw e
        }
      },
    })
    if (failure) throw failure
    const image = get(result)
    const pack = new Uint8Array(count * 23 + 8000)
    let offset = 0
    for (const field of [image.rgb, image.linear!, image.depth!, image.ids!, image.pcm]) {
      pack.set(new Uint8Array(field.buffer, field.byteOffset, field.byteLength), offset)
      offset += field.byteLength
    }
    if (offset !== pack.length) throw Error('size')
    const ready = now()
    const reply = await fetch(key, { method: 'POST', body: pack })
    if (!reply.ok) throw Error('delivery ' + reply.status)
    rows.push({ frame, start, ready, shots: shots.slice(), sent: now(), heap: usage() })
  }
  async function close() {
    meter.recordTransfers()
    const output = {
      ...report(),
      renderer: meter.renderer,
      totals: meter.totals,
      plan: plan.digest,
      warm,
      objects,
      rows,
    }
    labels.dispose()
    main.dispose()
    renderer.dispose()
    device.dispose()
    return output
  }
  Object.assign(globalThis, { warmup, draw, closeCapture: close })
}
Object.assign(globalThis, { prepare })
