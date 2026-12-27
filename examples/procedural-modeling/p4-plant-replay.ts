import {
  pickModelFace,
  type EvaluatedModel,
  type SolidPart,
} from '../../packages/engine/src/modeling/index.js'
import { modelWorld } from '../../packages/rendering/src/host/index.js'
import { EngineFault } from '../../packages/engine/src/result.js'
import { openPlant, posePlant } from './p4-plant.js'

function socket(part: SolidPart, name: string) {
  const key = part.deformation!.attachments![name]
  const i = part.solid.vertexKeys!.findIndex((k) => JSON.stringify(k) === JSON.stringify(key))
  if (i < 0) throw Error('Missing socket on ' + part.id)
  return part.solid.vertices[i]
}

/** CPU observations only. The GPU reader checks these positions against the actual frame. */
export function plantReplay(
  model: EvaluatedModel = openPlant().model,
  observe?: (frame: ReturnType<typeof posePlant>) => void,
) {
  const initial = model.parts.map((part) => part.deformation!.skin!)
  return [0, 1, 2].map((tick) => {
    const frame = posePlant(model, tick)
    observe?.(frame)
    const { artifact, parts, bounds, deformedPrototypes } = frame
    const world = modelWorld(artifact)
    const [stem, leaf, fruit] = parts
    const a = socket(stem, 'leaf'),
      b = socket(leaf, 'stem'),
      tip = socket(stem, 'fruit')
    const leafGap = Math.hypot(...a.map((v, k) => v - b[k]))
    const fruitGap = fruit.solid.vertices.reduce(
      (distance, p) => Math.min(distance, Math.hypot(...tip.map((v, k) => v - p[k]))),
      Infinity,
    )
    const item = artifact.instances.find((i) => i.part === leaf.id)!
    const hit = pickModelFace(artifact, { revision: artifact.revision, instance: item.id, triangle: 0 })
    if (!hit.ok) throw new EngineFault(hit.error)
    const centre = (k: number) =>
      [0, 1, 2].reduce((s, v) => s + item.mesh.positions[3 * item.mesh.indices[v] + k], 0) / 3
    const pixel = [Math.floor(640 + 144 * centre(0)), Math.floor(360 - 144 * (centre(1) - 1.5))]
    const bindings = parts.map((p) => p.deformation!.skin!)
    return {
      tick,
      edit: model.plan.revision,
      pixel,
      hit: hit.value,
      leafGap,
      fruitGap,
      bounds,
      deformedPrototypes,
      retainedBinds: bindings.filter((binding, i) => binding.bind === initial[i].bind).length,
      retainedWeights: bindings.filter((binding, i) => binding.rows === initial[i].rows).length,
      triangleCount: world.meshes.reduce((n, m) => n + m.indices.length / 3, 0),
      vertexBytes: world.meshes.reduce(
        (n, m) =>
          n +
          m.positions.byteLength +
          m.normals.byteLength +
          (m.uvs?.byteLength ?? 0) +
          (m.tangents?.byteLength ?? 0),
        0,
      ),
    }
  })
}

if (import.meta.main) for (const row of plantReplay()) console.log(JSON.stringify(row))
