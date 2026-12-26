import { createHash } from 'node:crypto'
import {
  materializeModel,
  modelSourceSchema,
  openModelSource,
  workshopV3,
  type ModelAssets,
  type ModelSource,
} from '../../../packages/engine/src/modeling/index.js'
import { EngineFault, type Result } from '../../../packages/engine/src/result.js'
import { solid, type Piece } from './kit.js'

export type Project = { source: ModelSource; assets: ModelAssets }
export function unwrap<T>(value: Result<T>): T {
  if (!value.ok) throw new EngineFault(value.error)
  return value.value
}

/** One versioned local asset per distinct profile and paint. Every placement keeps its semantic ID. */
export function project(id: string, pieces: readonly Piece[]): Project {
  const inputs = new Map<string, string>()
  const shapes: Record<string, NonNullable<ModelAssets['shapes']>[string]> = {}
  const compose: ModelSource['program']['compose'] = []
  for (const { id: part, shape, color, position, rotation, scale } of pieces) {
    const key = JSON.stringify([shape, color])
    let input = inputs.get(key)
    if (!input) {
      input = 'base_' + part
      const asset = 'shape_' + part
      const version = createHash('sha256').update(key).digest('hex')
      shapes[asset] = {
        version,
        space: 'local',
        unit: 'm',
        usage: 'solid',
        color,
        solid: solid(asset, shape),
      }
      inputs.set(key, input)
      compose.push({ use: 'part.asset@1', options: { id: input, asset, version } })
    }
    compose.push({
      use: 'part.place@1',
      options: {
        id: part,
        input,
        position: [...position],
        ...(rotation && { rotation: [...rotation] }),
        ...(scale && { scale: [...scale] }),
      },
    })
  }
  const source = modelSourceSchema.parse({
    kind: 'modeling.source',
    version: 1,
    id,
    library: workshopV3.name,
    unit: 'm',
    angle: 'rad',
    seed: 42,
    program: { version: 1, compose },
    outputs: pieces.map((p) => p.id),
  })
  return { source, assets: { shapes } }
}

export function openProject({ source, assets }: Project, revision = 0) {
  const model = unwrap(openModelSource(source, workshopV3, revision, assets))
  const artifact = unwrap(materializeModel(model.parts, revision))
  return { model, artifact }
}
