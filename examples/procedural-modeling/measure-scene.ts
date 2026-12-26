import {
  materializeModel,
  pickModelFace,
  type ModelArtifact,
} from '../../packages/engine/src/modeling/artifact'
import type { SolidPart } from '../../packages/engine/src/modeling/solid'
import { solidVolume } from '../../packages/engine/src/modeling/topology'
import {
  bilinearResolve,
  frame,
  geometry,
  present,
  simpleToneMap,
  surfaces,
} from '../../packages/rendering/src/features'
import { standardMaterial } from '../../packages/rendering/src/features/material'
import { lookAt, modelWorld, sceneData, type Camera } from '../../packages/rendering/src/host'
import { f32, feature, input, pass, read, render, wgsl, write } from '../../packages/rendering/src/index'
import { openModelSession, type ModelSession } from '../../packages/engine/src/modeling/session'
import { crateSource } from './crate'

export const size = [640, 360] as const
const position = [0, 8, 27] as const
export const camera: Camera = {
  position,
  rotation: lookAt(position, [0, 0, 0]),
  fov: 0.9,
  near: 0.1,
  aperture: 8,
  shutter: 1 / 125,
  iso: 100,
}
// The first is the initial display. The next 30 are the measured edits.
export const widths = Array.from({ length: 31 }, (_, i) => (i % 2 ? 8 : 10))

export const initial = crateSource(widths[0])

// Two calibration strips and five bits are drawn by the same lighting pass as the crate.
// The host checks both this marker and the silhouettes of the two plates on a screenshot.
export const documentB01 = render.define(
  'B01',
  sceneData({ textureSize: 64 }),
  frame(),
  surfaces(),
  geometry({ occlusion: false }),
  standardMaterial(),
  feature(
    'crate.light',
    { category: 'lighting', description: 'Illuminate B01 and stamp its display revision.' },
    pass.image('crate.light', {
      reads: [read('scene.depth', { as: 'depth' })],
      writes: [write('scene.color', { as: 'color', stage: 'lighting' })],
      uniforms: { revision: f32(input('crate.revision')) },
      program: {
        uses: ['gbuffer.surface'],
        code: wgsl`
        fn kernel(id: vec3u) -> Out {
          if (id.x < 56u) {
            let code = (u32(u.revision) << 2u) | 2u;
            let bit = (code >> (id.x / 8u)) & 1u;
            return Out(vec4f(vec3f(f32(bit) * 16000.0), 1.0));
          }
          let p = vec2i(id.xy);
          if (textureLoad(depth, p, 0) == 0.0) { return Out(vec4f(0.0, 0.0, 0.0, 1.0)); }
          let s = gbuffer_load(p);
          let sun = max(0.0, dot(s.normal, normalize(vec3f(-0.5, 1.0, 0.65))));
          return Out(vec4f((vec3f(0.04) + s.albedo) * (2800.0 + 7500.0 * sun), 1.0));
        }
      `,
      },
    }),
  ),
  bilinearResolve(),
  simpleToneMap({ curve: 'linear' }),
  present(),
)

// Probe a horizontal top triangle by height, without telling the picker the expected source key.
function inspectPlate(parts: readonly SolidPart[], artifact: ModelArtifact, id: string) {
  const part = parts.find((p) => p.id === id)
  if (!part) throw Error('Missing ' + id)
  const xs = part.solid.vertices.map((v) => v[0])
  const y = Math.max(...part.solid.vertices.map((v) => v[1]))
  for (const { part: owner, mesh, id: instance } of artifact.instances) {
    if (owner !== id) continue
    for (let i = 0; i < mesh.indices.length; i += 3) {
      if (!mesh.indices.subarray(i, i + 3).every((v) => Math.abs(mesh.positions[3 * v + 1] - y) < 1e-5))
        continue
      const hit = { instance, revision: artifact.revision, triangle: i / 3 }
      const pick = pickModelFace(artifact, hit)
      if (!pick.ok) throw Error(JSON.stringify(pick.error))
      return {
        hit,
        selection: pick.value,
        width: Math.max(...xs) - Math.min(...xs),
        y: y + part.matrix[10],
        volume: solidVolume(part.solid),
      }
    }
  }
  throw Error('Missing top of ' + id)
}

/** Feed the same editing operation as an author, in order, against a pinned version. */
export function crateSequence() {
  let session: ModelSession | undefined
  return (revision: number) => {
    const width = widths[revision]
    if (width === undefined || revision !== (session?.read().plan.revision ?? -1) + 1)
      throw Error('Unexpected B01 revision')
    const edit = {
      document: initial.id,
      revision: revision - 1,
      call: 'plate',
      field: 'width',
      value: width,
    }
    if (!session) {
      const opened = openModelSession(initial)
      if (!opened.ok) throw Error(JSON.stringify(opened.error))
      session = opened.value
    } else {
      const changed = session.edit(edit)
      if (!changed.ok) throw Error(JSON.stringify(changed.error))
    }
    const { parts, plan } = session.read()
    const result = materializeModel(parts, plan.revision)
    if (!result.ok) throw Error(JSON.stringify(result.error))
    const artifact = result.value
    const world = modelWorld(artifact, { id: 'B01' })
    const geometry = {
      width,
      evaluated: plan.revision,
      edit: revision ? edit : null,
      port: inspectPlate(parts, artifact, 'port'),
      starboard: inspectPlate(parts, artifact, 'starboard'),
    }
    if (revision === widths.length - 1) session.dispose()
    return { world: { ...world, environment: { 'crate.revision': world.revision } }, geometry }
  }
}
export type GeometryRecord = ReturnType<ReturnType<typeof crateSequence>>['geometry']
