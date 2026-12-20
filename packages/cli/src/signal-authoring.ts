import { z } from 'zod'
import { compileSignalsResult, gameSchema, signals, signalsResult, signalsSchema } from './core.js'
import { passThrough, readFile } from './contracts.js'
import {
  comparisonInputs,
  located,
  readOperand,
  readSource,
  source,
  type Diagnose,
  type SourceDocument,
} from './input.js'
import { mapSources } from './locations.js'
import { inputFile, unwrap } from './protocol.js'
import { operation } from './registry.js'

const bindings = signalsSchema.shape.bindings
const binding = bindings.element
export function readBindings(doc: SourceDocument, initial: boolean) {
  return doc.interpret((value) => {
    if (!Array.isArray(value)) return [binding.parse(value)]
    return (initial ? bindings : z.array(binding)).parse(value)
  })
}

// The first binding of a newly created document is always row zero.
// In a composition the old document already owns at least one binding.
function origins(base: SourceDocument, additional: SourceDocument, start: number): Diagnose {
  const locate = mapSources(base.diagnose, ([key, index, ...rest]) => {
    if (key === 'bindings' && typeof index === 'number' && index >= start) {
      return {
        diagnose: additional.diagnose,
        path: Array.isArray(additional.value) ? [index - start, ...rest] : rest,
      }
    }
    if (start === 0 && key === 'game' && index !== undefined)
      return { diagnose: base.diagnose, path: [index, ...rest] }
  })
  return (error) => {
    const [key, index] = error.path
    if (!key || (key === 'id' && start === 0) || (key === 'bindings' && index === undefined)) return []
    return locate(error)
  }
}

export const signalRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    id: 'required',
    summary: 'Connect one or more typed signal bindings to a standalone game',
    args: z.strictObject({
      ...source,
      game: inputFile('Game declaration to receive the controller (- for stdin)'),
      passThrough,
    }),
    result: signalsSchema,
    async run({ env, command }, args) {
      const files = comparisonInputs(env)
      const base = await readOperand(files, args.game, 'game')
      // Link only after the controller and all its rules have been added.
      const game = base.interpret(gameSchema.parse)
      const doc = await readSource(files, args)
      const ports = readBindings(doc, true)
      return located(origins(base, doc, 0), () => {
        const data = unwrap(signalsResult(command.resource.id!, game, ports))
        return unwrap(compileSignalsResult(data)).ir
      })
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append bindings in order and check the full set of clocks and target writers',
    args: z.strictObject({
      ...source,
      with: inputFile('Binding or list of bindings (- for stdin)'),
      passThrough,
    }),
    result: signalsSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const base = await readSource(files, args)
      const previous = base.interpret(signalsSchema.parse)
      const doc = await readOperand(files, args.with, 'with')
      const ports = readBindings(doc, false)
      return located(
        origins(base, doc, previous.bindings.length),
        () => unwrap(compileSignalsResult(signals(previous, ports))).ir,
      )
    },
  }),
]
