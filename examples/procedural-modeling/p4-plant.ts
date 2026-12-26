import {
  materializeModel,
  modelDisplayId,
  compileModelSource,
  evaluateModelCandidate,
  type ModelCallTrace,
  poseModel,
  workshopV3,
  type EvaluatedModel,
  type ModelAssets,
  type ModelArtifact,
  type XYZ,
} from '../../packages/engine/src/modeling/index.js'
import { EngineFault, type Result } from '../../packages/engine/src/result.js'
import { plantShapes, stemBrush } from './p4-plant-shapes.js'
import { windRig, windSample, windSkin, windWeights } from './p4-plant-wind.js'

function checked<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

function fruit(segments: number) {
  return [
    { use: 'distance.sphere@1', options: { id: 'ball', center: [0, 0, 0], radius: 0.125 } },
    {
      use: 'volume.sample@1',
      options: {
        id: 'fruitGrid',
        input: 'ball',
        origin: [-0.25, -0.25, -0.25],
        spacing: 0.5 / segments,
        count: [segments + 1, segments + 1, segments + 1],
        edge: 'reject',
      },
    },
    { use: 'volume.surface@1', options: { id: 'fruit', input: 'fruitGrid', method: 'tetra6', iso: 0 } },
  ]
}

const header = {
  kind: 'modeling.source',
  version: 1,
  id: 'plant',
  library: workshopV3.name,
  unit: 'm',
  angle: 'rad',
  seed: 42,
}
const stem = { asset: 'stemShape', version: '1' },
  leaf = { asset: 'leafShape', version: '1' }

/** Only authored calls enter the document. Each version of a topology has its own weights. */
export function plantSource(delta: XYZ = [0.04, 0, 0], segments = 16) {
  return {
    ...header,
    program: {
      version: 1,
      compose: [
        { use: 'part.asset@1', options: { id: 'stem', ...stem } },
        { use: 'part.sculpt@1', options: stemBrush(delta) },
        { use: 'part.skin@1', options: windSkin('movingStem', 'sculpted', 'stemWeights') },
        { use: 'part.asset@1', options: { id: 'leaf', ...leaf } },
        { use: 'part.skin@1', options: windSkin('movingLeaf', 'leaf', 'leafWeights') },
        ...fruit(segments),
        { use: 'part.place@1', options: { id: 'crown', input: 'fruit', position: [0, 2.125, 0] } },
        { use: 'part.skin@1', options: windSkin('movingFruit', 'crown', 'fruitWeights' + segments) },
      ],
    },
    outputs: ['movingStem', 'movingLeaf', 'movingFruit'],
  }
}

/** Prepare versioned project assets once, outside the per-tick path. A resampled fruit needs a new key set. */
export function plantAssets(segments = 16, trace?: ModelCallTrace[]): ModelAssets {
  const shapes = plantShapes()
  const plan = checked(
    compileModelSource(
      { ...header, program: { version: 1, compose: fruit(segments) }, outputs: ['fruit'] },
      workshopV3,
    ),
  )
  const candidate = checked(evaluateModelCandidate(plan))
  trace?.push(...candidate.trace)
  const prototype = candidate.model
  const full = () => 1
  return {
    shapes,
    rigs: { plantRig: { version: '1', rig: windRig() } },
    weights: {
      stemWeights: {
        version: '1',
        shape: stem,
        rows: windWeights(shapes.stemShape.solid, (p) => Math.max(0, Math.min(1, (p[1] - 0.75) / 0.5))),
      },
      leafWeights: { version: '1', shape: leaf, rows: windWeights(shapes.leafShape.solid, full) },
      ['fruitWeights' + segments]: { version: '1', rows: windWeights(prototype.parts[0].solid, full) },
    },
  }
}

export function openPlant(delta: XYZ = [0.04, 0, 0], segments = 16) {
  const trace: ModelCallTrace[] = []
  const assets = plantAssets(segments, trace)
  const plan = checked(compileModelSource(plantSource(delta, segments), workshopV3))
  const candidate = checked(evaluateModelCandidate(plan, assets))
  trace.push(...candidate.trace)
  return { model: candidate.model, assets, source: plan.source, trace }
}

/** Advance only the pose. Keep the editable model, rig binding and surface extraction shared. */
export function posePlant(model: EvaluatedModel, tick: number, speed = tick, displayRevision = tick) {
  const sample = windSample(tick, speed)
  const pose = checked(poseModel(model.parts, sample))
  const parts = pose.parts.map((p) => (p.id === 'movingFruit' ? { ...p, color: '#ec763c' } : p))
  const raw = checked(materializeModel(parts, displayRevision))
  const owner = modelDisplayId(model)
  // A world can show several independent edits of the same plant side by side.
  const prefix = [model.plan.source.id, owner, model.plan.revision, pose.tick, speed].join('/')
  const meshes = new Map(raw.meshes.map((m) => [m, { ...m, id: prefix + '/' + m.id }]))
  const artifact: ModelArtifact = {
    ...raw,
    pose: Object.freeze({ tick: pose.tick, owner, editRevision: model.plan.revision }),
    meshes: Array.from(meshes.values()),
    instances: raw.instances.map((i) => ({ ...i, mesh: meshes.get(i.mesh)! })),
  }
  return { ...pose, parts, artifact, revision: model.plan.revision, sample }
}
