// A tracked table owns its row changes. The host owns complete author snapshots for mixed inputs.
import { z } from 'zod'
import { rows } from '../../packages/engine/src/composition/index.js'
import {
  collection,
  compare,
  compile,
  execute,
  field,
  inputs,
  math,
} from '../../packages/engine/src/operation/index.js'
import { bindWorldOperation, type WorldCommit } from '../../packages/engine/src/worlds/index.js'
import {
  compareModelEvaluations,
  observeModel,
  readModelInputs,
  type ModelInputs,
} from '../../packages/engine/src/modeling/index.js'
import { read } from './p3-assets.js'

const schema = {
  faces: z.array(z.object({ id: z.string(), role: z.string() })),
  length: z.number().positive(),
}
const slots = inputs(schema)
const width = read(compile(math.divide(slots.length, collection.count(slots.faces)), { inputs: schema }))
const armor = read(
  compile(collection.count(collection.filter(slots.faces, compare.equals(field('role'), 'armor'))), {
    inputs: { faces: schema.faces },
  }),
)
const scope = { id: 'preview', generation: 1 }
type Step = { length: number; faceRevision: number }
function observe(input: ModelInputs, x: number) {
  return read(observeModel(input, [], [{ path: ['width'], unit: 'm', value: [x] }]))
}
/** Replay both histories. The deliberately stale probe is never the source of the published width. */
export function mixedHistory(changeRows: boolean) {
  const faces = ['top', 'bottom', 'left', 'right', 'front', 'back'].map((id) => ({ id, role: 'armor' }))
  const table = rows.track(faces)
  const byRole = read(armor.open({ inputs: { faces: table } }))
  const probe = bindWorldOperation(
    scope,
    width,
    (current: () => WorldCommit<Step>) => ({
      inputs: { length: () => current().state.length, faces: table },
    }),
    (edit) => edit.state.faceRevision,
  )
  try {
    return [12, 18].map((length, i) => {
      const tick = i + 1
      if (i && changeRows) {
        table.commit([{ id: 'top', patch: { role: 'window' } }])
        faces[0] = { id: 'top', role: 'window' }
      }
      const cut = {
        scope,
        request: 7 + i,
        baseRevision: i,
        definition: 'panel@1',
        seed: 42,
        quality: 'full',
        precision: 'cpu64',
        assets: [],
        stamps: ['length', 'faces'].map((name) => ({
          scope,
          clock: 'author',
          at: tick,
          source: [name],
          revision: name === 'length' ? tick : table.revision,
        })),
      }
      const snapshot = read(readModelInputs(cut, { cut, values: { length, faces } }))!
      const full = read(execute(width, { inputs: snapshot.values }))
      const tracked = read(
        probe.read({
          scope,
          tick,
          at: tick,
          state: { length, faceRevision: table.revision },
          outputs: [],
          stopped: false,
        }),
      )
      const comparison = read(
        compareModelEvaluations(observe(snapshot, full), observe(snapshot, tracked)),
      )
      return { cut, roleCount: byRole.read(), mode: byRole.mode.kind, full, tracked, comparison }
    })
  } finally {
    probe.dispose()
    byRole.dispose()
    table.dispose()
  }
}
if (import.meta.main)
  for (const change of [false, true]) console.log(JSON.stringify(mixedHistory(change)))
