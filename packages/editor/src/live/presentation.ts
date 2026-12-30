import type { ProjectDocument } from 'everlight-engine/modeling'
import { growthSource, widthControl } from '../../../../examples/procedural-modeling/castella/design'

/** Adding the control and changing its value must undo as a single source edit. */
export function firstWidthEdit(doc: ProjectDocument, values: Record<string, number>) {
  const { source } = doc.read()
  const { entry: path, root } = source
  if (
    root.id !== 'castella' ||
    !Object.hasOwn(values, 'widthPct') ||
    Object.hasOwn(root.inputs, 'widthPct')
  )
    return
  const input = JSON.parse(source.files.find((f) => f.path === path)!.text)
  input.inputs.widthPct = widthControl
  input.presentation ??= growthSource()
  Object.assign(input.values, values)
  return {
    changes: [{ path, beforeDigest: source.digests[path], text: JSON.stringify(input, null, 2) + '\n' }],
  }
}

export function presentationFields(doc: ProjectDocument, selected?: string) {
  const { source, model } = doc.read()
  const fields = doc.inspect(selected)
  const { presentation } = source.root
  if (source.root.id !== 'castella' || !presentation) return { fields }
  const part = selected && model.parts.get(selected)?.id
  const generated = selected === 'throat_coat' || selected === 'throat_down_coat'
  if (selected && !generated && !/^(barrel|withers|neck|mane)/.test(part || selected)) return { fields }
  const i = presentation.program.compose.findIndex(
    (c) => c.options.id === presentation.outputs.width?.from,
  )
  if (i < 0) return { fields }
  const path = ['presentation', 'program', 'compose', i, 'options', 'formula']
  const span = source.span(source.entry, path)
  const cause = {
    node: presentation.outputs.width.from,
    path: `presentation.program.compose[${i}].options.formula`,
    value: 'values.widthPct',
    parents: generated ? ['barrel_coat', 'head_honey'] : [],
    ...(span.ok && { source: span.value }),
  }
  const extra = doc
    .inspect()
    .filter((f) => f.field === 'widthPct' && !fields.some((g) => g.field === f.field))
  return { fields: [...fields, ...extra], cause }
}
