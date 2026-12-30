import { z } from 'zod'
import * as animation from 'everlight-engine/animation'
import * as operation from 'everlight-engine/operation'
import { EngineFault, attempt, issue, type Result } from 'everlight-engine/result'
import { morph, type MorphPlan } from '@everlight/deformation'
import type { Exhibit } from '../studio'

export const widthControl = {
  type: 'number',
  label: '성체 목 굵기 (%)',
  min: 1,
  max: 150,
  step: 1,
  default: 76,
} as const
export const extensionMetres = 0.418
const clock = 'growth',
  library = 'giraffe@1',
  use = 'giraffe.proportions@1'
const schemas = {
  age: z.number().min(0).max(1),
  widthPct: z.int().min(widthControl.min).max(widthControl.max),
}
const age = { source: 'age', unit: 'normalized', clock } as const
const pct = { source: 'widthPct', contract: 'percent@1', clock }
function read<T>(r: Result<T>): T {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
export function growthSource(): animation.AnimationSource {
  const { widthPct, age: t } = operation.inputs(schemas)
  const curve = operation.math.smoothstep(0.08, 0.95, t)
  const width = operation.math.interpolate(1, operation.math.divide(widthPct, 100), curve)
  const formula = read(operation.compile(width, { inputs: schemas })).document
  const node = animation.animationCall(
    use,
    {
      id: 'proportions',
      pct: { input: 'widthPct' },
      age: { input: 'age' },
      formula: z.json().parse(formula),
      extensionMetres,
    },
    'ratio',
  )
  const recipe = animation.animationRecipe({ width: node })
  return {
    kind: 'animation.source',
    version: 1,
    id: 'giraffe',
    library,
    inputs: { age, widthPct: pct },
    program: recipe.program,
    outputs: { ...recipe.outputs, extension: { from: node.ref.from, output: 'extension' } },
  }
}

const input = (
  declaration: typeof pct | typeof age,
  port: animation.AnimationPort,
  schema: z.ZodType,
) => ({
  declaration,
  port,
  validate: (v: unknown) => schema.safeParse(v).success,
})
const inputs = {
  age: input(age, { kind: 'scalar', unit: age.unit, clock }, schemas.age),
  widthPct: input(pct, { kind: 'control', contract: pct.contract, clock }, schemas.widthPct),
}
const schema = z.strictObject({
  id: z.string(),
  pct: animation.animationRefSchema,
  age: animation.animationRefSchema,
  formula: z.json(),
  extensionMetres: z.number().min(0).max(1),
})
function link(source: animation.AnimationSource) {
  const formulas = new Map<string, (v: Record<string, unknown>) => number>()
  const op = animation.animationOperation(schema, {
    revision: '1',
    body: { growth: 1 },
    sockets: (o) => ({
      age: { ref: o.age, path: ['age'], expect: inputs.age.port },
      widthPct: { ref: o.pct, path: ['pct'], expect: inputs.widthPct.port },
    }),
    outputs(o) {
      const plan = read(operation.compile(o.formula as operation.Document, { inputs: schemas }))
      formulas.set(o.id, (v) => {
        const value = read(
          operation.execute(plan, {
            inputs: { age: schemas.age.parse(v.age), widthPct: schemas.widthPct.parse(v.widthPct) },
          }),
        )
        return z.number().positive().parse(value)
      })
      return {
        ratio: { kind: 'scalar', unit: 'ratio', clock },
        extension: { kind: 'scalar', unit: 'm', clock },
      }
    },
    evaluate(o, values) {
      const t = Math.max(0, Math.min(1, ((values.age as number) - 0.14) / 0.86))
      return { ratio: formulas.get(o.id)!(values), extension: o.extensionMetres * t * t * (3 - 2 * t) }
    },
  })
  const plan = read(morph.compile(source, { library, inputs, operations: { [use]: op } }))
  const { width, extension } = plan.source.outputs
  if (width?.output !== 'ratio' || extension?.output !== 'extension' || width.from !== extension.from)
    throw new EngineFault(
      issue('animation.portMismatch', { phase: 'compile', path: ['presentation', 'outputs'] }),
    )
  return plan
}
// A value edit can produce a new project object. Only the immutable linked plan
// is shared. Sampling, last success and listeners belong to each view.
const legacy = growthSource()
let cached: { key: string; plan: MorphPlan } | undefined
export function bindGrowth(model: Pick<Exhibit, 'presentation' | 'values'>) {
  const source = model.presentation ?? legacy
  const key = JSON.stringify(source)
  if (cached?.key !== key) cached = { key, plan: link(source) }
  const session = read(cached.plan.open())
  const widthPct = model.values?.widthPct ?? widthControl.default
  return (age: number) => {
    const { values } = read(session.evaluate({ age, widthPct }))
    return { neckWidth: values.width as number, neckExtension: values.extension as number }
  }
}
export function validateGrowth(candidate: Exhibit) {
  return attempt(
    () => {
      if (candidate.presentation && candidate.values?.widthPct === undefined)
        throw new EngineFault(
          issue('animation.input', { phase: 'compile', path: ['values', 'widthPct'] }),
        )
      const sample = bindGrowth(candidate)
      for (const age of [0, 0.5, 1]) sample(age)
    },
    'compile',
    'animation.input',
  )
}
