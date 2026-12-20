import { z } from 'zod'
import {
  compileSoundtrackResult,
  musicSchema,
  soundtrack,
  soundtrackResult,
  soundtrackSchema,
  type Music,
  type Soundtrack,
} from './core-audio.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, readOperand, source, type SourceDocument } from './input.js'
import { overlaidSource } from './locations.js'
import { prepareMusic, prepareSoundtrack } from './music-plan.js'
import { timelineEntries } from './ordered-parts.js'
import { presentationSeconds } from './presentation-time.js'
import { inputFile, text, unwrap, type Environment } from './protocol.js'
import { operation } from './registry.js'

const subject = z.strictObject({ ...source, passThrough })
export const reports = timelineEntries('outputs', soundtrackSchema.shape.outputs)
const operand = inputFile('A committed game output or ordered output list (- for stdin)').optional()

function assemble(
  env: Environment,
  doc: SourceDocument,
  base: Music | Soundtrack,
  withFile?: string,
  score?: SourceDocument,
) {
  const count = base.kind === 'music' ? 0 : base.outputs.length
  return reports.append(
    env,
    doc,
    count,
    withFile,
    (additions) => {
      const recording = unwrap(soundtrackResult(base, additions))
      return unwrap(compileSoundtrackResult(recording)).ir
    },
    overlaidSource(doc.diagnose, ['music'], score?.diagnose),
  )
}

export const soundtrackRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    summary: 'Attach committed outputs to a score to make a reusable recording',
    args: subject.extend({ with: operand }),
    result: soundtrackSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const { plan, doc } = await prepareMusic(files, args)
      return assemble(files, doc, plan.ir, args.with, doc)
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append outputs or replay the complete recording against a replacement score',
    args: subject.extend({
      with: operand,
      music: inputFile('Replacement score (- for stdin)').optional(),
    }),
    conditions: [{ when: 'music', otherwise: { require: ['with'] } }],
    result: soundtrackSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const { plan, doc } = await prepareSoundtrack(files, args)
      const score = args.music ? await readOperand(files, args.music, 'music') : undefined
      const base = score ? soundtrack(score.interpret(musicSchema.parse), plan.ir.outputs) : plan.ir
      return assemble(files, doc, base, args.with, score)
    },
  }),
  operation({
    ...readFile,
    verb: 'branch',
    summary: 'Retain outputs through a time and optionally replace the future with new ones',
    args: subject.extend({
      at: text.describe('Absolute cut time in seconds or as a duration'),
      with: operand,
    }),
    result: soundtrackSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const time = presentationSeconds(args.at)
      const { plan, doc } = await prepareSoundtrack(files, args)
      const retained = unwrap(plan.branch(time))
      if (!args.with) return retained.ir
      return reports.append(
        files,
        doc,
        retained.ir.outputs.length,
        args.with,
        (additions) => unwrap(retained.branch(time, additions)).ir,
      )
    },
  }),
]
