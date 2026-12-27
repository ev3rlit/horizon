/** Open independently serialized role streams inside the device consumer. */
import { evaluate, perspective, type Vec3 } from 'everlight-engine/camera'
import { openSource, render, type OutputJob, type TakeGrant } from '@everlight/cinematic-production'
import { open, type Backend } from '../../packages/rendering/tests/gpu/temporal.kit'
import { photograph, portrait } from '../../packages/rendering/tests/gpu/camera.world'
import { exposureOf, type Instance } from '../../packages/rendering/src/host'
import { digest } from '../../packages/engine/src/cinematic/data.js'
import type { Result } from '../../packages/engine/src/cinematic/result.js'
import { cameraFor, worldAt } from './stage.js'

function get<T>(result: Result<T>): T {
  if (!result.ok) throw Error(result.error.code)
  return result.value
}
function deny(r: Result<unknown>) {
  if (r.ok || r.error.code !== 'cine.authority') throw Error('Unapproved observation or output')
  return r.error.code
}
type Input = { api: Backend; width: number; height: number; files: string[] }
export async function shoot({ api, width, height, files }: Input) {
  const { device, view, close } = await open(api)
  try {
    if (device.capabilities.backend !== api) throw Error('Wrong API')
    const geometry = worldAt(0)
    const fixed = geometry.instances.filter(
      (item) => !['red', 'chest', 'left', 'right', 'cart', 'panel'].includes(item.id),
    )
    const reports = []
    for (const text of files) {
      let active = true
      const file: unknown = JSON.parse(text)
      const deniedOpen = deny(openSource(file, () => false, 'publish'))
      const grant: TakeGrant = (header, role) =>
        active && header.grant === 'public1' && header.roles.some((r) => r[0] === role)
      const source = get(openSource(file, grant, 'publish'))
      const { header } = source
      const ready = () =>
        header.roles.every(
          ([role]) => source.authorize(role, 'read') && source.authorize(role, 'publish'),
        )
      if (!ready()) throw Error('Missing role permission')
      const item = await view({
        document: photograph(),
        world: geometry,
        camera: portrait,
        size: [width, height],
        frames: 1,
      })
      let renderCalls = 0,
        audioCalls = 0
      const rows = []
      try {
        await item.update({ jitter: false })
        const read = (role: string, tick: number) => get(source.read(role, tick))
        const frameRange = [2591, 2594] as const
        const job: OutputJob = {
          schema: 'cinematic.job.1',
          destination: 'device-readback',
          scene: header.scene[0],
          view: item.id,
          api,
          source: header.id,
          revision: String(header.revision),
          width,
          height,
          frameRange,
          samples: 4,
          cuts: [0, 240, 1080, 1800],
          metadata: { sourceDigest: source.digest, channel: 'scene.resolved' },
        }
        const expose = async (time: number) => {
          const tick = Math.floor((time * header.clock.rate[0]) / header.clock.rate[1])
          const target = read('target', tick) as Vec3
          const actor = read('actor', tick) as Instance[]
          const set = read('set', tick) as Instance[]
          const camera = get(
            evaluate(
              { mode: 'follow', offset: [0, 0, 6], damping: 0, lens: perspective(2 * Math.atan(0.5)) },
              { target, generation: header.scope[1], space: { boxes: [] } },
              { seq: renderCalls + 1, dt: 0, aspect: width / height },
            ),
          ).display
          const world = {
            ...geometry,
            id: 'stream' + header.id,
            revision: renderCalls + 1,
            instances: [...fixed, ...set, ...actor],
          }
          await item.update({ world, camera: cameraFor(camera) })
          item.render({ time, delta: 0, cut: true })
          renderCalls++
          const image = await item.capture('scene.resolved')
          if (image.width !== width || image.height !== height || image.channels < 3)
            throw Error('Unexpected readback')
          const linear = new Float32Array(width * height * 3)
          const gain = exposureOf(portrait)
          for (let i = 0, k = 0; i < image.data.length; i += image.channels)
            for (let c = 0; c < 3; c++) linear[k++] = image.data[i + c] * gain
          return {
            linear,
            trace: {
              numerator: Math.round(time * 384),
              tick,
              target: digest(target),
              set: digest(set),
              actor: digest(actor),
              linear: digest(new Uint8Array(linear.buffer)),
            },
          }
        }
        const audio = (start: number, end: number) => {
          audioCalls++
          const pcm = new Int16Array((end - start) * 2)
          for (let tick = Math.floor(start / 800); tick * 800 < end; tick++) {
            const sample = read('pcm', tick) as [number, number] | null
            if (sample && tick * 800 >= start) pcm.set(sample, (tick * 800 - start) * 2)
          }
          return pcm
        }
        for (const samples of [1, 4] as const) {
          for (let frame: number = frameRange[0]; frame < frameRange[1]; frame++) {
            const trace: Awaited<ReturnType<typeof expose>>['trace'][] = []
            const sum = new Float64Array(width * height * 3)
            const result = get(
              await render({ ...job, samples }, frame, {
                authorize: ready,
                audio,
                async sample(time) {
                  const shot = await expose(time)
                  trace.push(shot.trace)
                  for (let i = 0; i < sum.length; i++) sum[i] += shot.linear[i]
                  return shot.linear
                },
              }),
            )
            let maxError = 0,
              min = 255,
              max = 0
            // Compare the production result with an independent float64 linear-light sum.
            for (let i = 0; i < sum.length; i++) {
              const x = Math.min(1, Math.max(0, sum[i] / samples))
              const expected = Math.round(
                255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055),
              )
              maxError = Math.max(maxError, Math.abs(expected - result.rgb[i]))
              min = Math.min(min, result.rgb[i])
              max = Math.max(max, result.rgb[i])
            }
            rows.push({
              frame,
              samples,
              trace,
              display: digest(result.rgb),
              pcm: digest(new Uint8Array(result.pcm.buffer)),
              maxError,
              min,
              max,
            })
          }
        }
        const callsBefore = [renderCalls, audioCalls]
        active = false
        const deniedRead = deny(source.read('actor', 6480))
        const deniedOutput = deny(
          await render(job, 2592, {
            authorize: ready,
            audio,
            sample: async (time) => (await expose(time)).linear,
          }),
        )
        reports.push({
          id: header.id,
          digest: source.digest,
          rows,
          deniedOpen,
          deniedRead,
          deniedOutput,
          callsBefore,
          renderCalls,
          audioCalls,
        })
      } finally {
        item.dispose()
      }
    }
    return reports
  } finally {
    close()
  }
}
Object.assign(globalThis, { shoot })
