// A tracked table owns its row changes. The host owns complete author snapshots for mixed inputs.
import { z } from 'zod'
import { rows } from '../../packages/engine/src/composition/index.js'
import {
  collection,
  compare,
  compile,
  execute,
  field,
  fields,
  inputs,
  math,
} from '../../packages/engine/src/operation/index.js'
import { bindWorldOperation, type WorldCommit } from '../../packages/engine/src/worlds/index.js'
import {
  compareModelEvaluations,
  inspectModelArguments,
  openModelDocument,
  proposeModelEdit,
  observeModel,
  readModelInputs,
  type ModelInputs,
} from '../../packages/engine/src/modeling/index.js'
import { read } from './p3-assets.js'
import { armorSource } from './armor.js'

const schema = {
  faces: z.array(z.object({ id: z.string(), role: z.string(), key: z.array(z.string()) })),
  length: z.number().positive(),
}
const slots = inputs(schema)
const plateWidth = math.divide(slots.length, collection.count(slots.faces))
const selected = collection.filter(slots.faces, compare.equals(field('role'), 'armor'))
const width = read(compile(plateWidth, { inputs: schema }))
const armor = read(compile(collection.count(selected), { inputs: { faces: schema.faces } }))
/** The face identities and width use one snapshot, including when only the length changes. */
export const panelCalculation = {
  plan: read(
    compile(
      fields({
        width: plateWidth,
        armor: collection.map(selected, field<string[]>('key')),
      }),
      { inputs: schema },
    ),
  ),
  bindings: [{ call: 'plate', field: 'width', output: 'width' }],
} as const
const scope = { id: 'preview', generation: 1 }
type Step = { length: number; faceRevision: number }
function observe(input: ModelInputs, x: number) {
  return read(observeModel(input, [], [{ path: ['width'], unit: 'm', value: [x] }]))
}
/** Replay both histories. The deliberately stale probe is never the source of the published width. */
export function mixedHistory(changeRows: boolean | 'swap') {
  const document = read(
    openModelDocument(armorSource('query', 2), {
      scope,
      calculation: panelCalculation,
      initialRequest: 6,
    }),
  )
  const sides = ['+Y', '-Y', '-X', '+X', '+Z', '-Z']
  const panel = document.read().model.parts[0].solid
  const faces = ['top', 'bottom', 'left', 'right', 'front', 'back'].map((id, i) => ({
    id,
    role: 'armor',
    key: z.array(z.string()).parse(panel.faces.find((face) => face.key[2] === sides[i])?.key),
  }))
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
    return (changeRows === 'swap' ? [12, 18, 18] : [12, 18]).map((length, i) => {
      const tick = i + 1
      if (i && changeRows) {
        const patches =
          i === 1
            ? [{ id: 'top', patch: { role: 'window' } }]
            : [
                { id: 'top', patch: { role: 'armor' } },
                { id: 'bottom', patch: { role: 'window' } },
              ]
        table.commit(patches)
        for (const { id, patch } of patches)
          Object.assign(
            faces.find((f) => f.id === id)!,
            patch,
          )
      }
      const base = document.read().model
      const cut = {
        scope,
        request: 7 + i,
        baseRevision: i,
        definition: base.plan.contentId,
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
      const argument = inspectModelArguments(base).find(
        (a) => a.call === 'plate' && a.field === 'width',
      )!
      const edit = proposeModelEdit(base.plan, scope, argument, full)
      const job = read(
        document.stage(edit, {
          inputs: {
            cut,
            snapshot,
            current: (approved) => approved.stamps[1].revision === table.revision,
          },
        }),
      )
      read(job.complete())
      const state = document.read()
      const published = state.calculated!.outputs
      return {
        cut,
        values: snapshot.values,
        roleCount: byRole.read(),
        mode: byRole.mode.kind,
        full,
        tracked,
        comparison,
        published,
      }
    })
  } finally {
    document.dispose()
    probe.dispose()
    byRole.dispose()
    table.dispose()
  }
}
if (import.meta.main)
  for (const change of [false, true, 'swap'] as const) console.log(JSON.stringify(mixedHistory(change)))
