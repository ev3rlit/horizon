import { render } from '@everlight/rendering'
import { rotate, type Vec3 } from '@everlight/rendering/host'
import * as authoring from 'everlight-engine/authoring'
import * as modeling from 'everlight-engine/modeling'
import * as operation from 'everlight-engine/operation'
import { EngineFault, type Result } from 'everlight-engine/result'
import { connect, lens, studioFor, type Exhibit, type Size } from '../studio'
import { bindPortrait, portraitCoat, portraitMuzzle } from './coat'
import { castellaProject, pollZ } from './design'
import { growPose, moment } from './growth'
import { bindGrowth } from './presentation'
import { shoulders } from './mantle'
import { strideAt } from './stride'
import { giraffeSet } from './studio'
import { daylight, savanna } from './savanna'

export const growthStudio = studioFor<Exhibit>((env) => {
  const set = giraffeSet(env)
  const place = savanna()
  return {
    present: set.present,
    world(model, matte, revision) {
      const rest = set.world(model, matte, revision)
      // Face, throat and trunk all sample the same rest-frame markings.
      const meshes = rest.meshes.map(bindPortrait)
      const pad = rest.instances.find((r) => r.mesh === 'head_velvet')?.surface
      const surfaces = rest.surfaces.map((s) => {
        if (s.id === pad) return { ...s, program: 'portraitMuzzle', extra: [0] }
        return s.program === 'calfHead' ? { ...s, program: 'portraitCoat' } : s
      })
      return { ...rest, meshes, surfaces }
    },
    document: render.define('GiraffeGrowth', set.document, portraitCoat, portraitMuzzle, ...daylight),
    motion(rest, body) {
      const animate = set.motion(rest, body)
      if (!animate) return
      const proportions = bindGrowth(body)
      // All subpixel samples in an exposure share a single posed world.
      let previous = -1,
        result = rest
      return (seconds: number) => {
        if (previous === seconds) return result
        const { travel, body: base, glance, distance } = moment(seconds)
        const shape = { ...base, ...proportions(base.age) }
        result = operation.pipe(
          animate(seconds, travel),
          (pose) => growPose(pose, shape, body.dimensions.neckLength, glance, travel, rest),
          (pose) => ({
            ...pose,
            surfaces: pose.surfaces.map((s) =>
              s.program === 'portraitMuzzle' ? { ...s, extra: [shape.facialMaturity] } : s,
            ),
          }),
          (pose) => place(pose, distance, shape.stature),
        )
        previous = seconds
        return result
      }
    },
  }
})

export function growthLens(t: number, aspect: number, neckLength = 565) {
  const ease = (a: number, b: number) => {
    const u = Math.min(1, Math.max(0, (t - a) / (b - a)))
    return u * u * (3 - 2 * u)
  }
  const s = moment(t).body
  const extra = (neckLength - 565) / 1000
  const height = s.stature * (1.675 + extra + s.legExtension + s.neckExtension + s.skull * 0.3)
  const turn = 0.48 - 0.18 * ease(0, 7.7) + 0.06 * ease(8, 12)
  const distance = 9.5 + 4.05 * ease(1, 8) - 0.31 * ease(9, 12) + 5 * Math.max(0, extra)
  const h = height * 0.504 + 0.4 * (1 - ease(2, 8))
  const aim = -0.194 * s.stature
  const cam = lens(
    [distance * Math.cos(turn), 1.21 + 0.65 * ease(1, 10), aim - distance * Math.sin(turn)],
    [0, h, aim],
    aspect,
  )
  return { ...cam, iso: 198, fov: 2 * Math.atan(Math.max(0.214, 0.19 / aspect)) }
}

// Follow the poll through both walking joints. Keep enough room for the
// horns and the lower lip as the giraffe turns to the camera.
export function portraitLens(t: number, aspect: number, neckLength = 565) {
  const { travel, body: s, glance } = moment(t)
  const trunk = strideAt(travel).body
  const delta = rotate(trunk.neck, [
    0,
    1.675 + (neckLength - 565) / 1000 - shoulders[1],
    pollZ - shoulders[2],
  ])
  const poll = rotate(trunk.rotation, [delta[0], delta[1] + shoulders[1], delta[2] + shoulders[2]])
  const size = s.stature * s.skull
  const aim: Vec3 = [
    (poll[0] + trunk.position[0]) * s.stature + 0.08 * size,
    (poll[1] + trunk.position[1] + s.legExtension + s.neckExtension) * s.stature +
      (0.038 - 0.046 * s.facialMaturity - 0.029 * glance) * size,
    (poll[2] + trunk.position[2] - s.reach) * s.stature -
      (0.117 + 0.023 * s.facialMaturity - 0.045 * glance) * size,
  ]
  const turn = 0.3 - 0.28 * s.age + 0.056 * glance
  const distance = (2.04 + 0.11 * s.facialMaturity + 0.05 * glance) * size
  const cam = lens(
    [aim[0] + distance * Math.cos(turn), aim[1] + 0.075 * size, aim[2] - distance * Math.sin(turn)],
    aim,
    aspect,
  )
  return { ...cam, iso: 198, fov: 2 * Math.atan(Math.max(0.19, 0.23 / aspect)) }
}

function read<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
export async function film(
  canvas: HTMLCanvasElement,
  size: Size,
  portrait = false,
  project: Parameters<typeof authoring.readModelProjectSync>[0] = castellaProject(),
  api: 'webgl2' | 'webgpu' = 'webgpu',
) {
  const lighting = new URL('../rally/lighting/studio.rgba16f.gz', import.meta.url).href
  const src = read(authoring.readModelProjectSync(project))
  const model = read(read(modeling.compileModelProject(src)).evaluate(src.root.values, false))
  const device = await connect(canvas, api)
  const aspect = size[0] / size[1]
  const camera = portrait ? portraitLens : growthLens
  const studio = await growthStudio(
    device,
    lighting,
    model,
    camera(0, aspect, model.dimensions.neckLength),
    size,
    false,
  )
  return {
    adapter: device.adapter,
    point: studio.point,
    async expose(seconds: number, samples: number) {
      const cam = camera(seconds, aspect, model.dimensions.neckLength)
      for (let i = 0; i < samples; i++)
        await studio.frame(model, false, cam, size, i === 0, undefined, undefined, seconds)
    },
    close() {
      try {
        return studio.dispose()
      } finally {
        device.device.dispose()
      }
    },
  }
}
