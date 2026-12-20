import { z } from 'zod'
import {
  assembleEffect,
  compileVfxResult,
  effectParts,
  impactVfx,
  layerSchema,
  removeLayer,
  replacementLayer,
  vfxSchema,
  type EffectPart,
} from './core-vfx.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source } from './input.js'
import { overlaidSource } from './locations.js'
import { editChoice, orderedOrigins, orderedParts } from './ordered-parts.js'
import { inputFile, unwrap } from './protocol.js'
import { operation } from './registry.js'

export const layerParts = orderedParts(effectParts.element, effectParts)
const operand = inputFile('Effect, parallel group, layer, edit or ordered list (- for stdin)')
function compile(name: string, prefix: EffectPart[], additions: EffectPart[]) {
  const declaration = unwrap(assembleEffect(name, prefix, additions))
  return unwrap(compileVfxResult(declaration)).ir
}
export const effectRecipes = [
  operation({
    verb: 'create',
    id: 'required',
    effect: 'read',
    permissions: ['read'],
    argumentPermissions: { with: ['filesystem'] },
    summary: 'Start an empty effect or extend the engine impact preset with ordered declarations',
    args: z.strictObject({ base: z.enum(['impact']).optional(), with: operand.optional(), passThrough }),
    result: vfxSchema,
    async run({ env, command }, args) {
      const name = command.resource.id!
      const prefix = args.base ? [impactVfx()] : []
      if (!args.with) return compile(name, prefix, [])
      const extra = await readOperand(env, args.with, 'with')
      const parts = layerParts.read(extra)
      return located(orderedOrigins('parts', extra, prefix.length, false, extra), () =>
        compile(name, prefix, parts),
      )
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append declarations or replace or remove a layer, then resolve all dependencies together',
    args: z.strictObject({
      ...source,
      passThrough,
      with: operand.optional(),
      remove: vfxSchema.shape.id.optional(),
      replace: inputFile('Replacement particle layer with an existing ID (- for stdin)').optional(),
    }),
    conditions: editChoice,
    result: vfxSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const doc = await readSource(files, args)
      // Resolve only after merging. A layer can refer to an ID added by
      // the operand, or a removal can invalidate an earlier dependency.
      const { id, parts } = doc.interpret(vfxSchema.parse)
      const count = parts.length
      if (args.remove) {
        const change = removeLayer(args.remove)
        // The appended remove instruction has no corresponding file range.
        return located(
          (error) => (error.path[0] === 'parts' && error.path[1] === count ? [] : doc.diagnose(error)),
          () => compile(id, parts, [change]),
        )
      }
      if (args.replace) {
        const extra = await readOperand(files, args.replace, 'replace')
        const change = replacementLayer(extra.interpret(layerSchema.parse))
        const diagnose = overlaidSource(doc.diagnose, ['parts', count, 'layer'], extra.diagnose)
        return located(diagnose, () => compile(id, parts, [change]))
      }
      const extra = await readOperand(files, args.with!, 'with')
      const additions = layerParts.read(extra)
      const diagnose = orderedOrigins('parts', doc, count, false, extra)
      return located(diagnose, () => compile(id, parts, additions))
    },
  }),
]
