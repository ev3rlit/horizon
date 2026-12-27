/** Fixed 04 inputs. Column-major palettes, unit bind, a single diagonal and a common world. */
import { geometry } from 'everlight-engine/geometry'
import { skin } from '@everlight/skinning'
import { skeleton } from '@everlight/articulation'
import { contact } from '@everlight/contact'
import { pose } from '@everlight/pose'
import { transform, type Vec3 } from 'everlight-engine/spatial'
import {
  axis,
  lattice,
  space,
  compileSurface,
  readSurface,
  scalarField,
  surface,
  surfacePort,
} from 'everlight-engine/field'
import { quantity } from 'everlight-engine/units'
import { compile, execute } from 'everlight-engine/operation'
import type { Result } from 'everlight-engine/result'
import { compileIndexedDeformation, deformWorld } from '@everlight/rendering/integration'
import { lookAt } from '@everlight/rendering/host'
export type GridPath = 'cpu' | 'vertex' | 'indexed'
export type Config = { path: GridPath; joints: 2 | 64; views: 1 | 2 }
export const size = [1280, 720] as const
export const corners: number[] = []
for (let j = 0; j < 63; j++)
  for (let i = 0; i < 63; i++) {
    const a = j * 64 + i
    corners.push(a, a + 1, a + 65, a, a + 65, a + 64)
  }
export const camera = (eye: number) => ({
  position: [0.5 + eye * 0.1, 0.5, 3] as const,
  rotation: lookAt([0, 0, 3], [0, 0, 0]),
  near: 0.04,
  fov: 2 * Math.atan(0.25),
})

export function grid({ joints, path }: Config, compiled?: (elapsedMs: number) => void) {
  const bind = geometry.create({
    key: 'sheet',
    positions: Array.from({ length: 4096 }, (_, i) => [(i % 64) / 63, (i >>> 6) / 63, 0]),
  })
  const ids = Array.from({ length: joints }, (_, k) => 'J' + k)
  const roots = skeleton.define(
    'Grid',
    ids.map((k) => skeleton.joint(k, null)),
  )
  const rest = pose.rest(roots)
  const binding = skin.bind(
    bind,
    ids,
    bind.pointKeys.flatMap((vertexKey, i) => {
      const u = ((i % 64) * (joints - 1)) / 63,
        k = Math.floor(u),
        w = u - k
      const row = (q: number, weight: number) => ({ vertexKey, jointKey: ids[q], weight })
      return w ? [row(k, 1 - w), row(k + 1, w)] : [row(k, 1)]
    }),
  )
  // All joints translate. Their rotation and the authored corner directions stay identical.
  const normals = Array(corners.length).fill([0, 0, 1]),
    tangents = Array(corners.length).fill([1, 0, 0, 1])
  const identity = {
    instance: 'sheet',
    generation: 1,
    mappingRevision: 1,
    bindingRevision: binding.revision,
  }
  const surface = {
    key: bind.key,
    revision: bind.revision,
    topology: bind.topology,
    corners,
    normals,
    tangents,
  }
  const vertex = { positions: bind.positions, table: binding.table }
  const start = performance.now()
  const indexed =
    path === 'indexed' ? compileIndexedDeformation({ ...identity, sample: surface, vertex }) : undefined
  if (indexed) compiled?.(performance.now() - start)
  return (tick: number) => {
    const local = pose.fromTransforms(
      roots,
      Object.fromEntries(
        ids.map((id, k) => [
          id,
          {
            ...rest.locals[id],
            translation: [0, 0, 0.05 * Math.sin(2 * Math.PI * (tick / 60 + k / joints))] as Vec3,
          },
        ]),
      ),
    )
    const palette = skin.palette(binding, pose.forward(local).globals)
    const checked = skin.linearBlend(palette, binding, bind)
    return deformWorld(
      {
        id: 'grid',
        revision: tick,
        meshes: [],
        textures: [],
        environment: {},
        lights: [
          {
            kind: 'directional',
            id: 'sun',
            direction: [0, -0.6, -0.8],
            color: [1, 1, 1],
            illuminance: 10000,
          },
        ],
        surfaces: [{ id: 'skin', program: 'skin' }],
        instances: [{ id: 'sheet', mesh: 'sheet', surface: 'skin', position: [0, 0, 0] }],
      },
      {
        scope: 'grid',
        generation: 1,
        tick,
        at: tick,
        path: path === 'indexed' ? 'vertex' : path,
        instances: [
          indexed
            ? indexed({ positions: checked.positions, palette })
            : {
                ...identity,
                sample: { ...surface, positions: checked.positions },
                ...(path === 'vertex' && { vertex: { ...vertex, palette } }),
              },
        ],
      },
    )
  }
}
function take<T>(value: Result<T>) {
  if (!value.ok) throw Error(JSON.stringify(value.error))
  return value.value
}
/** E, the taller rider. Keep four chains in a single resolved pose. */
export function rider() {
  const terrain = compileSurface(
    surface(
      scalarField(lattice(space('Road', 'm'), axis(10, 11, 2), axis(-1, 1, 2)), 'm', [0, 0.5, 0, 0.5]),
      quantity('m', 0.1),
    ),
  )
  const limb = (id: string, h: number, z: number, r: number) => [
    skeleton.joint(id, null, { translation: [0, h, z] }),
    skeleton.joint(id + 'B', id, { translation: [r, 0, 0] }),
    skeleton.joint(id + 'C', id + 'B', { translation: [r, 0, 0] }),
  ]
  const sides = [-0.2, 0.2]
  const base = pose.rest(
    skeleton.define(
      'Rider',
      sides.flatMap((z, i) => [...limb('arm' + i, 1.5, z, 1), ...limb('leg' + i, 1.2, z, 0.8)]),
    ),
  )
  const plans = sides.map((z) =>
    take(compile(readSurface('ground', 10.25, z), { ports: { ground: surfacePort(terrain) } })),
  )
  const body = transform.translation([10, 0, 0])
  const bike = transform.translation([11, 0, 0])
  return () => {
    let local = base
    for (const [i, z] of sides.entries()) {
      const hit = take(execute(plans[i], {}))
      const foot = transform.applyPoint(
        transform.inverse(body),
        contact.predict(hit.position, hit.normal, 0.05),
      )
      const hand = transform.applyPoint(transform.relative(body, bike), [0, 1.5, z])
      for (const [id, goal, pole] of [
        ['arm' + i, hand, [0, 0, 1]],
        ['leg' + i, foot, [1, 0, 0]],
      ] as const)
        local = pose.reachWithReport([id, id + 'B', id + 'C'], goal, pole, 'reject', local).value
    }
    const resolved = pose.forward(local)
    let error = 0
    for (const [i, z] of sides.entries())
      for (const [id, x, y] of [
        ['arm' + i, 1, 1.5],
        ['leg' + i, 0.25 - 0.05 / Math.sqrt(5), 0.125 + 0.1 / Math.sqrt(5)],
      ] as const) {
        const m = pose.at(id + 'C', resolved)
        error = Math.max(error, Math.hypot(m[12] - x, m[13] - y, m[14] - z))
      }
    if (!(error <= 0.001)) throw Error('contact error ' + error)
    return error
  }
}
