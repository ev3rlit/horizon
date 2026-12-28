import {
  render,
  feature,
  pass,
  read,
  write,
  texture,
  extent,
  wgsl,
} from '../../../packages/rendering/src'
import type { Device } from '../../../packages/rendering/src/device/types'
import type { Camera, RenderWorld } from '../../../packages/rendering/src/host'
import { photoDocument, photoRenderer, type Stage } from './photography'
import type { Environment } from './environment'
import type { Studio } from './camera'

// Keep all dependencies live during preparation without resizing or writing the visible canvas.
const check = feature(
  'rally.ready',
  { category: 'output', description: 'Await the offscreen display pipeline' },
  texture('rally.pixel', { format: 'rgba8unorm', size: extent.fixed(1, 1) }),
  pass.image('rally.ready', {
    effect: true,
    reads: [read('display.color', { as: 'image' })],
    writes: [write('rally.pixel', { as: 'pixel' })],
    program: { code: wgsl`fn kernel(id:vec3u)->Out{return Out(textureLoad(image,vec2i(0),0));}` },
  }),
)

// Preparation is cancellable. Only the latest request may make the old picture obsolete.
export function requests() {
  let revision = 0
  return {
    next() {
      const mine = ++revision
      return () => mine === revision
    },
    cancel() {
      revision++
    },
  }
}

export async function replacement(
  device: Device,
  env: Environment,
  style: Studio,
  stage: Stage,
  world: RenderWorld,
  camera: Camera,
  size: readonly [number, number],
  current: () => boolean,
  deadline: <T>(ms: number, work: () => Promise<T>) => Promise<T>,
) {
  const renderer = photoRenderer(device, env)
  const live = photoDocument(style, env, stage)
  const offscreen = render.define('RallyReady', live, render.remove('present', 'feature'), check)
  let view: Awaited<ReturnType<typeof renderer.view>> | undefined
  let published = false
  try {
    const candidate = await deadline(55000, () =>
      renderer.view({
        id: 'light',
        world,
        camera,
        size,
        jitter: stage === 'photo',
        document: offscreen,
      }),
    )
    view = candidate
    const count = style === 'studio' ? 6 : 1
    for (let i = 0; i < count; i++) {
      if (!current()) return
      await deadline(15000, async () => {
        candidate.render({ time: i / 60, delta: 1 / 60, cut: i === 0 })
        await device.idle()
        const proof = candidate.inspect()
        if (
          !proof.execution.submitted ||
          proof.passes.some((p) => p.pass === 'present.show' && p.state === 'ran')
        )
          throw Error('Invalid pending view')
        if (style === 'studio' && proof.metrics['render.probes.faces'] !== 2)
          throw Error('Missing studio probe')
      })
    }
    if (!current()) return
    await deadline(55000, () => candidate.update({ document: live }))
    if (!current()) return
    published = true
    return { view, renderer }
  } finally {
    if (!published) {
      view?.dispose()
      renderer.dispose()
    }
  }
}
