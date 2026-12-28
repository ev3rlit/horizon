import { z } from 'zod'
import {
  defineFeature,
  modelDefinitions,
  openModelDocument,
  inspectModelArguments,
  proposeModelEdit,
  evaluateModelCandidate,
  openModelMaterializer,
  type ModelSource,
  type EvaluatedModel,
} from '../../../packages/engine/src/modeling'
import { defaults, keys, layout, parameters, read, type Values, type Key } from './parameters'

// This sheet is the actual cargo floor, with the opening and the frame referenced to its faces.
// The same authored call drives all of the more detailed pressings in assembly.ts.
const recipe = parameters.safeExtend({ id: z.literal('deck') })
export const library = modelDefinitions(
  'talus@1',
  'talus/double-cab/1',
  {
    'talus.pickup@1': defineFeature(recipe, ({ id, ...p }) => {
      const d = layout(p)
      return [
        {
          use: 'shape.box@1',
          options: {
            id: 'blank',
            width: (d.bodyWidth - 2 * (d.tread + 60)) / 1000,
            height: 0.038,
            depth: d.bedLength / 1000,
          },
        },
        {
          use: 'part.place@1',
          options: {
            id,
            input: 'blank',
            position: [0, (d.floor - 19) / 1000, (d.start + d.end) / 2000],
          },
        },
      ]
    }),
  },
  { version: 4 },
)
export function source(p: Values = defaults): ModelSource {
  return {
    kind: 'modeling.source',
    version: 1,
    id: 'talus',
    library: library.name,
    unit: 'm',
    angle: 'rad',
    seed: 42,
    program: { version: 1, compose: [{ use: 'talus.pickup@1', options: { id: 'deck', ...p } }] },
    outputs: ['deck'],
  }
}
export function values(data: unknown): Values {
  const stored = z
    .strictObject({
      kind: z.literal('modeling.source'),
      version: z.literal(1),
      id: z.literal('talus'),
      library: z.literal(library.name),
      unit: z.literal('m'),
      angle: z.literal('rad'),
      seed: z.literal(42),
      program: z.strictObject({
        version: z.literal(1),
        compose: z.tuple([z.strictObject({ use: z.literal('talus.pickup@1'), options: recipe })]),
      }),
      outputs: z.tuple([z.literal('deck')]),
    })
    .parse(data)
  const { id: _, ...p } = stored.program.compose[0].options
  return Object.freeze(p)
}

export function documentSession(initial = defaults) {
  const doc = read(
    openModelDocument(source(initial), { scope: { id: 'talus', generation: 1 }, definitions: library }),
  )
  let p = values(doc.read().model.plan.source)
  const emit = openModelMaterializer()
  let chain = read(evaluateModelCandidate(doc.read().model.plan))
  function materialize(model: EvaluatedModel) {
    if (model.plan !== chain.model.plan) chain = read(chain.next(model.plan))
    return read(emit(chain.model.parts, model.plan.revision).result).instances[0]
  }
  let deck = materialize(doc.read().model)
  function update(next: Values) {
    const { model, scope } = doc.read()
    const changed = keys.filter((k) => next[k] !== p[k])
    if (changed.length) {
      const args = inspectModelArguments(model)
      const edits = changed.map((k) =>
        proposeModelEdit(
          model.plan,
          scope,
          args.find((a) => a.field === k)!,
          next[k],
        ),
      )
      const accepted = read(read(doc.stage(edits)).complete()).model
      deck = materialize(accepted)
      p = values(accepted.plan.source)
    }
    return { deck, p, model: doc.read().model }
  }
  return {
    doc,
    update,
    path(k: Key) {
      return inspectModelArguments(doc.read().model).find((a) => a.field === k)!.path
    },
  }
}
