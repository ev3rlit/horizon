import { z } from 'zod'
import { compileRigResult, rigResult, rigSchema, type Rig } from './core-animation.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source, type Diagnose } from './input.js'
import { mapSources, overlaidSource } from './locations.js'
import { inputFile, unwrap } from './protocol.js'
import { operation } from './registry.js'

const { skeleton, motion } = rigSchema.shape
const input = z.strictObject({ ...source, passThrough })
const movement = inputFile('Clip or blend tree to link to the skeleton (- for stdin)')

function link(diagnose: Diagnose, body: z.output<typeof skeleton>, animation: z.output<typeof motion>) {
  // The wire schemas have checked both parts, but do not brand measure
  // expressions. The public builder and compiler check the combined IR.
  return located(diagnose, () => {
    const declaration = unwrap(
      rigResult<Rig['skeleton'], Rig['motion']>(body as Rig['skeleton'], animation as Rig['motion']),
    )
    return unwrap(compileRigResult(declaration)).ir
  })
}
export const rigRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    summary: 'Bind a skeleton to the named channels of a clip or blend tree',
    args: input.extend({ motion: movement }),
    result: rigSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const main = await readSource(files, args)
      const body = main.interpret(skeleton.parse)
      const extra = await readOperand(files, args.motion, 'motion')
      const animation = extra.interpret(motion.parse)
      const diagnose = mapSources(main.diagnose, ([key, ...path]) => {
        if (key === 'skeleton') return { diagnose: main.diagnose, path }
        if (key === 'motion') return { diagnose: extra.diagnose, path }
      })
      return link(diagnose, body, animation)
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Replace one part of a rig and check the new channel bindings',
    args: input.extend({
      motion: movement.optional(),
      skeleton: inputFile('Replacement skeleton (- for stdin)').optional(),
    }),
    conditions: [
      { when: 'motion', then: { exclude: ['skeleton'] }, otherwise: { require: ['skeleton'] } },
    ],
    result: rigSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const main = await readSource(files, args)
      const parts = main.interpret(rigSchema.parse)
      if (args.motion) {
        const extra = await readOperand(files, args.motion, 'motion')
        return link(
          overlaidSource(main.diagnose, ['motion'], extra.diagnose),
          parts.skeleton,
          extra.interpret(motion.parse),
        )
      }
      const extra = await readOperand(files, args.skeleton!, 'skeleton')
      return link(
        overlaidSource(main.diagnose, ['skeleton'], extra.diagnose),
        extra.interpret(skeleton.parse),
        parts.motion,
      )
    },
  }),
]
