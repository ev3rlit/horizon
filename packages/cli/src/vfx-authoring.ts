import { z } from 'zod'
import {
  assembleEffect,
  compileVfxResult,
  effectParts,
  impactVfx,
  layerSchema,
  removeLayer,
  replaceLayer,
  vfxSchema,
  type EffectPart,
} from './core-vfx.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, readSource, source } from './input.js'
import { editChoice, orderedEditor, orderedParts } from './ordered-parts.js'
import { inputFile, unwrap } from './protocol.js'
import { operation } from './registry.js'

export const layerParts = orderedParts(effectParts.element, effectParts)
const operand = inputFile('Effect, parallel group, layer, edit or ordered list (- for stdin)')
function compile(name: string, prefix: EffectPart[], additions: EffectPart[]) {
  const declaration = unwrap(assembleEffect(name, prefix, additions))
  return unwrap(compileVfxResult(declaration)).ir
}
const editor = orderedEditor({
  read: layerParts.read,
  compile,
  field: 'layer',
  replace: (extra) => replaceLayer(extra.interpret(layerSchema.parse)),
  remove: removeLayer,
})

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
    run({ env, command }, args) {
      const prefix = args.base ? [impactVfx()] : []
      return editor.create(env, command.resource.id!, args.with, prefix)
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
      const base = doc.interpret(vfxSchema.parse)
      return editor.compose(files, args, doc, base)
    },
  }),
]
