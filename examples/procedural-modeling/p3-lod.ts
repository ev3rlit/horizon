import {
  materializeModel,
  selectModelLevel,
  type ModelArtifact,
  type SolidPart,
} from '../../packages/engine/src/modeling/index.js'
import { withLevels } from '../../packages/rendering/src/features/index.js'
import { deriveTangents, modelWorld, validateWorld } from '../../packages/rendering/src/host/index.js'
import { generateAsset, initial, read } from './p3-assets.js'
import { revolve } from './engine-shapes.js'

export const boltPart = 'ship/detail/bolt'
const port = 'ship/armor/port'

/** Use the existing B05 candidate zone. Preserve its full source when omitting a decorative bolt. */
export function shipLOD(level: 0 | 1, revision: number = level) {
  const { artifact: base, report } = read(generateAsset('B05', initial, revision))
  const candidates = report.facts.find((row) => row.path[0] === 'detail-zone')!.value as {
    x: number
    z: number
    blockedBy: string | null
  }[]
  const site = candidates.find((row) => !row.blockedBy)
  if (!site) throw Error('No detail zone')
  const bolt: SolidPart = {
    id: boltPart,
    color: '#e7aa48',
    role: 'ornament',
    matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, site.x, 2, site.z],
    solid: revolve(
      'bolt',
      [
        [0, 0],
        [0.1, 0],
        [0.1, 0.14],
        [0.08, 0.16],
        [0, 0.16],
      ],
      6,
    ),
  }
  const detail = read(materializeModel([bolt], revision)).instances[0]
  const mesh = { ...detail.mesh, id: 'bolt' }
  const source: ModelArtifact = {
    ...base,
    meshes: [...base.meshes, mesh],
    instances: [...base.instances, { ...detail, mesh, id: 'drawBolt' }],
  }
  const plate = base.instances.find((i) => i.part === port)!
  const coarse = withLevels(plate.mesh, { levels: 1 }).levels![0]
  const { artifact, reduced } = read(
    selectModelLevel(source, {
      omit: level ? [boltPart] : [],
      required: [
        { part: port },
        { part: 'ship/hull', face: ['body', 'face', '+Y'] },
        { part: 'ship/engine' },
        { part: 'ship/radiator' },
        { part: 'ship/cockpit' },
      ],
      reductions: level ? [{ mesh: plate.mesh.id, indices: coarse.indices }] : [],
    }),
  )
  const full = modelWorld(artifact, { id: 'B05' })
  const world = validateWorld({
    ...full,
    meshes: full.meshes.map((m) => {
      const indices = reduced.get(m.id)
      if (!indices) return m
      const next = { ...m, indices }
      return { ...next, tangents: deriveTangents(next) }
    }),
  })
  return { source, artifact, world, level, plate: plate.id }
}
