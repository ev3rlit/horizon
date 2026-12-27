import type { ModelArtifact } from '../../packages/engine/src/modeling/index.js'
import {
  bilinearResolve,
  clusteredLights,
  deferredLighting,
  environmentSlots,
  frame,
  geometry,
  lightingSlots,
  present,
  simpleToneMap,
  skyBackground,
  surfaces,
  surfaceShading,
} from '../../packages/rendering/src/features'
import {
  lookAt,
  modelWorld,
  sceneData,
  validateWorld,
  type Camera,
  type Light,
} from '../../packages/rendering/src/host'
import { render } from '../../packages/rendering/src/index'
import { cameraFor } from './verify-scene'
import { p2Style } from './p2-style'
import { markTriangles, samplePasses } from './p2-passes'

export const p2Size = [1280, 720] as const
export const corridorCamera: Camera = {
  position: [40, 52, 3],
  rotation: lookAt([40, 52, 3], [40, 2, 3], [0, 0, -1]),
  fov: 2 * Math.atan(0.5),
  near: 0.1,
  aperture: 8,
  shutter: 1 / 125,
  iso: 100,
}

type Site = Readonly<{ part: string; variant: number; u: number; v: number; mark: boolean }>
type WorkshopView = Readonly<{
  subject: 'crate' | 'corridor'
  seed: number
  pose: 0 | 1
  sites?: readonly Site[]
}>

const base = render.define(
  'Workshop',
  sceneData({ textureSize: 64 }),
  frame(),
  environmentSlots(),
  surfaces(),
  geometry({ occlusion: false, transition: 0, pixelError: 0, minimumPixels: 0 }),
  lightingSlots({ sky: [1300, 1900, 2600] }),
  surfaceShading(),
  deferredLighting(),
  clusteredLights(),
  skyBackground({ sun: false }),
  bilinearResolve(),
  simpleToneMap(),
  present(),
  ...p2Style,
)
const measured = render.define('WorkshopInspection', base, samplePasses)

// The two poses and seeds are disjoint, even if the host starts each pose on revision zero.
// This number is only an attachment to a frame, never an address for an authored part.
export function frameStamp(artifact: ModelArtifact, seed: number, pose: 0 | 1) {
  const stamp = artifact.revision * 4 + 2 * (seed - 42) + pose + 1
  if (![42, 43].includes(seed) || stamp > 0xffffff || !Number.isSafeInteger(stamp))
    throw Error('Unexpected inspection stamp')
  return stamp
}

export function p2Scene(artifact: ModelArtifact, { subject, seed, pose, sites = [] }: WorkshopView) {
  const floor = subject === 'corridor'
  const stamp = frameStamp(artifact, seed, pose)
  const indexes = new Map(artifact.instances.map(({ id }, i) => [id, i + 1]))
  const variants = new Map(sites.map((s) => [s.part, s]))
  if (variants.size !== sites.length) throw Error('Duplicate style for a module')
  const mapped = modelWorld(artifact, {
    id: subject + '-' + seed,
    paint: ({ id, part, mesh, material }) => {
      const light = part.startsWith('lamp')
      const site = variants.get(part)
      const metal = material === 'metal' || part.includes('bolts')
      const top = mesh.faces.flatMap((f, i) =>
        JSON.stringify(f) === '["plate","face","+Y"]' ? [i] : [],
      )
      const module = /^m[0-7]$/.test(part) && top.length > 0
      if (module && (!mesh.uvs || top.length !== 2 || top[1] !== top[0] + 1))
        throw Error('Missing plate chart for ' + part)
      return {
        program: light ? 'worklight' : 'workshop',
        baseColor:
          part === 'port' || (module && Number(part[1]) % 4 === 0)
            ? [0.76, 0.24, 0.05, 1]
            : /^(rail|edge|casing)/.test(part)
              ? [0.055, 0.095, 0.16, 1]
              : [0.24, 0.37, 0.51, 1],
        // Surface inputs followed by the mapping from the visible frame to its source.
        extra: [
          site?.variant ?? 0.5,
          site?.u ?? 0,
          site?.v ?? 0,
          module && site?.mark ? 1 : 0,
          indexes.get(id)!,
          module ? Number(part[1]) + 1 : metal ? -1 : 0,
          top[0] ?? 0,
          stamp,
        ],
      }
    },
  })
  const lights: Light[] = [
    {
      kind: 'directional',
      id: 'key',
      direction: [0.48, -0.86, -0.29],
      color: [1, 0.91, 0.79],
      illuminance: 21100,
    },
  ]
  for (const { id, part, matrix: m } of artifact.instances)
    if (part.startsWith('lamp')) {
      lights.push({
        id,
        kind: 'point',
        position: [m[9] + m[3], m[10] + m[4], m[11] + m[5]],
        color: [0.35, 0.74, 1],
        candela: 12500,
        range: 7,
      })
    }
  const world = validateWorld({
    ...mapped,
    lights,
    meshes: floor ? mapped.meshes.map(markTriangles) : mapped.meshes,
  })
  return {
    world,
    document: floor ? measured : base,
    camera: floor ? corridorCamera : cameraFor('crate', 'still'),
    size: p2Size,
    jitter: false,
    retain: floor,
  }
}
