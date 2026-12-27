import { open, type Backend } from '../../packages/rendering/tests/gpu/temporal.kit'
import { portrait, photograph } from '../../packages/rendering/tests/gpu/camera.world'
import { exposureOf } from '../../packages/rendering/src/host'
import { evaluate, perspective } from '../../packages/engine/src/camera/index.js'
import { pin } from '../../packages/engine/src/observation/index.js'
import { render, lensDelta } from '../../packages/cinematic-production/src/index.js'
import { plan, request, settings, get } from './fixture.js'
import { cameraFor, worldAt } from './stage.js'

type Draw = (frame: number, samples: 1 | 4, source: 'stage1' | 'take7', amend: boolean) => Promise<void>
async function start(api: Backend, width: number, height: number, endpoint: string) {
  const { view } = await open(api)
  const v = await view({
    document: photograph(),
    camera: portrait,
    world: worldAt(0),
    size: [width, height],
    frames: 1,
  })
  const stops = [0, ...plan.data.cuts]
  const draw: Draw = async (frame, samples, source, amend) => {
    const stage = source === 'stage1'
    const config = settings(v.id, stage ? 'set' : 'master')
    async function expose(time: number) {
      const f = time * 24
      const {
        section,
        definition: { body },
        rig,
      } = get(plan.inspect(f))
      const o = get(pin(request(f, frame, stage ? 'stage' : 'take').observation, config.grant))
      try {
        const subject = (o.values[rig.target] as Record<string, readonly [number, number, number]>)[
          rig.anchor
        ]
        if (!('verticalRad' in body)) throw Error('This retake edits angles only')
        const lens = perspective(
          body.verticalRad + (amend ? (lensDelta(frame, [2568, 2616], 4) * Math.PI) / 180 : 0),
        )
        const sample = get(
          evaluate(
            { ...body, lens },
            { target: subject, generation: o.generation, space: { boxes: [] } },
            {
              seq: frame,
              dt: 0,
              aspect: width / height,
              progress: (f - section.span[0]) / (section.span[1] - section.span[0]),
            },
          ),
        )
        await v.update({ camera: cameraFor(sample.display), world: worldAt(o.at) })
        v.render({ time, delta: 0, cut: true })
      } finally {
        o.release()
      }
    }
    // A single exposure can use the renderer's final sRGB surface directly.
    async function single() {
      if (!config.grant.valid()) throw Error('cine.authority')
      await expose(frame / 24)
      const { channels, data } = await v.capture('display.color')
      const rgb = new Uint8Array(width * height * 3)
      for (let i = 0, k = 0; i < data.length; i += channels) {
        rgb[k++] = Math.round(data[i] * 255)
        rgb[k++] = Math.round(data[i + 1] * 255)
        rgb[k++] = Math.round(data[i + 2] * 255)
      }
      return { rgb }
    }
    const image =
      samples === 1
        ? await single()
        : get(
            await render(
              {
                schema: 'cinematic.job.1',
                scene: plan.scene.id,
                revision: '7',
                destination: 'port',
                view: v.id,
                api,
                source,
                width,
                height,
                samples,
                frameRange: [0, 2880],
                cuts: stops,
              },
              frame,
              {
                authorize: config.grant.valid,
                audio: (from, to) => new Int16Array((to - from) * 2),
                async sample(time) {
                  await expose(time)
                  const { channels, data } = await v.capture('scene.resolved')
                  const linear = new Float32Array(width * height * 3),
                    exposure = exposureOf(portrait)
                  for (let i = 0, k = 0; i < data.length; i += channels) {
                    const gain = exposure
                    for (let c = 0; c < 3; c++) linear[k++] = data[i + c] * gain
                  }
                  return linear
                },
              },
            ),
          )
    const token = (globalThis as typeof globalThis & { retakeToken: string }).retakeToken
    const posted = await fetch(endpoint + '/' + token, {
      method: 'POST',
      body: new Uint8Array(image.rgb),
    })
    if (!posted.ok) throw Error('delivery failed ' + posted.status)
  }
  Object.assign(globalThis, { draw })
}
Object.assign(globalThis, { start })
