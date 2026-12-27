/** @module Compose inspection and comparison tools without an editor dependency. */
import { ui, type Part, type Ports } from 'everlight-engine/ui'
import { components } from './index.js'
const message = { type: 'message' },
  amount = { type: 'range' },
  inspect = { type: 'record' }
const part = (key: string, id: string, inputs: Record<string, unknown>, outputs = {}) =>
  ui.use(key, ui.ref('everlight', id, 1), inputs, outputs)
export const durability = ui.define({
  kind: 'widget',
  id: 'durability',
  version: 1,
  inputs: { title: message, amount },
  outputs: { inspect },
  body: ui.group(
    'body',
    [
      part('title', 'label', { text: ui.input('title') }),
      ui.slot(
        'display',
        { inputs: { title: message, amount }, role: 'meter' },
        part('meter', 'meter', { title: ui.input('title'), amount: ui.input('amount') }),
      ),
      part('inspect', 'button', { label: '상세' }, { activate: ui.emit('inspect') }),
    ],
    { layout: ui.distribute('block', 6) },
  ),
})
export const comparison = ui.tool({
  id: 'comparison',
  version: 1,
  inputs: { a: amount, b: amount },
  outputs: { inspect },
  body: ui.group(
    'body',
    ['a', 'b'].map((key) =>
      part(
        key,
        'durability',
        { title: key.toUpperCase(), amount: ui.input(key) },
        { inspect: ui.emit('inspect', { id: key }) },
      ),
    ),
    { layout: ui.distribute('inline', 12) },
  ),
})
/** Specialise the inspector to an application-owned field without changing its engine. */
export function inspector(id: string, inputs: Ports, outputs: Ports, field: Part, key = 'valueEditor') {
  return ui.tool({
    id,
    version: 1,
    inputs,
    outputs,
    body: ui.group('body', [ui.slot(key, { inputs, outputs }, field)]),
  })
}
const ports = { label: message, confirmed: { type: 'number' } }
export const valueInspector = inspector(
  'valueInspector',
  ports,
  { change: inspect },
  part(
    'editor',
    'numeric',
    { label: ui.input('label'), confirmed: ui.input('confirmed') },
    { change: ui.emit('change') },
  ),
)
export const tools = { everlight: [...components, durability, comparison, valueInspector] }

/** An inspector describes fields, never their host's document or write authority. */
export type InspectorField = {
  id: string
  label: string
  unit?: string
  editor?: { min: number; max: number; whole?: boolean }
}

/** A named field can be composed again inside a project-owned inspector. */
export function inspectionField({ id, label, unit, editor }: InspectorField): Part {
  const value = ui.input('values', id)
  const description = unit ?? ''
  if (!editor) return ui.text(id, value, { name: label, description })
  return ui.control(id, {
    role: 'spinbutton',
    name: label,
    description,
    value,
    min: editor.min,
    max: editor.max,
    ...(editor.whole && { step: 1 }),
    outputs: { commit: ui.emit('change', { field: ui.constant(id), value: ui.event('value') }) },
  })
}

export function inspectionForm(id: string, fields: readonly InspectorField[]) {
  const command = (key: string, label: string) =>
    part(key, 'button', { label }, { activate: ui.emit(key) })
  const values: Ports = Object.fromEntries(
    fields.map(({ id, editor }) => [
      id,
      editor
        ? { type: editor.whole ? 'integer' : 'number', range: [editor.min, editor.max] }
        : { type: 'string' },
    ]),
  )
  return ui.tool({
    id,
    version: 1,
    inputs: { title: message, category: message, values: { type: 'record', fields: values } },
    outputs: { change: inspect, focus: inspect, move: inspect },
    body: ui.group(
      'inspector',
      [
        ui.group(
          'heading',
          [
            part('title', 'label', { text: ui.input('title') }),
            part('category', 'label', { text: ui.input('category') }),
            command('move', '위치 편집'),
            command('focus', '대상 확대'),
          ],
          { layout: ui.distribute('inline', 4) },
        ),
        ui.group('fields', fields.map(inspectionField), { layout: ui.distribute('block', 8) }),
      ],
      { layout: ui.distribute('block', 12) },
    ),
  })
}
