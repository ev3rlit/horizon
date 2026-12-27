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

/** A host region is a named, versioned outlet. No component or callbacks enter the source. */
export const region = ui.define({
  kind: 'widget',
  id: 'region',
  version: 1,
  inputs: { name: message },
  body: ui.group('content', [], { role: 'group', name: ui.input('name') }),
})
export const panelTools = { everlight: [...tools.everlight, region] }
export type PanelField = {
  id: string
  label: string
  kind:
    | 'slot'
    | 'panel'
    | 'column'
    | 'row'
    | 'tabs'
    | 'value'
    | 'number'
    | 'text'
    | 'toggle'
    | 'select'
    | 'slider'
    | 'button'
    | 'progress'
  parent?: string
  unit?: string
  min?: number
  max?: number
  step?: number
}

/** Compose host outlets and controls in the same tool. The host supplies per-instance values. */
export function panelForm(id: string, version: number, fields: readonly PanelField[]) {
  const byParent = new Map<string | undefined, PanelField[]>()
  const ids = new Set<string>()
  for (const field of fields) {
    if (ids.has(field.id)) throw new TypeError('Duplicate panel field ' + field.id)
    ids.add(field.id)
    const children = byParent.get(field.parent) ?? []
    children.push(field)
    byParent.set(field.parent, children)
  }
  const roles: Record<string, string> = {
    number: 'spinbutton',
    text: 'textbox',
    toggle: 'checkbox',
    select: 'combobox',
    slider: 'slider',
    button: 'button',
    progress: 'progressbar',
  }
  const regionPart = (field: PanelField): Part => {
    ids.delete(field.id)
    const { id: key, label, kind, unit, min, max, step } = field
    if (kind === 'slot' || kind === 'panel')
      return ui.slot(
        key,
        { role: 'group', inputs: { name: message } },
        part('region', 'region', { name: label }),
      )
    if (kind === 'column' || kind === 'row' || kind === 'tabs')
      return ui.group(key, (byParent.get(key) ?? []).map(regionPart), {
        role: 'group',
        name: label,
        layout: ui.distribute(kind === 'row' ? 'inline' : 'block', 6),
      })
    if (kind === 'value') return ui.text(key, label, { name: label, description: unit ?? '' })
    if (!Object.hasOwn(roles, kind)) throw new TypeError('Unknown panel field ' + kind)
    return ui.control(key, {
      role: roles[kind],
      name: label,
      description: unit ?? '',
      ...(min !== undefined && { min }),
      ...(max !== undefined && { max }),
      ...(step !== undefined && { step }),
      outputs:
        kind === 'progress'
          ? {}
          : kind === 'button'
            ? { activate: ui.emit('activate', { field: ui.constant(key) }) }
            : { edit: ui.emit('change', { field: ui.constant(key), value: ui.event('raw') }) },
    })
  }
  const children = (byParent.get(undefined) ?? []).map(regionPart)
  if (ids.size) throw new TypeError('Unreachable panel field ' + ids.values().next().value)
  return ui.tool({
    id,
    version,
    outputs: { change: inspect, activate: inspect },
    body: ui.group('panel', children, {
      layout: ui.distribute('block', 8),
    }),
  })
}

/**
 * Present a named observation, with its unit kept separate from the number.
 * @example valueField({ key: 'height', label: 'Height', text: ui.input('height', 'value', 'current'), unit: 'm' })
 */
export function valueField({
  key,
  label,
  text,
  unit,
}: {
  key: string
  label: string
  text: unknown
  unit?: string
}): Part {
  return ui.group(
    key,
    [
      ui.text('label', label),
      ui.text('amount', text, { name: label, style: { numeric: true } }),
      ...(unit ? [ui.text('unit', unit)] : []),
    ],
    { layout: ui.distribute('inline', 8) },
  )
}

/**
 * Keep the full user's text, including incomplete decimals. Emit a local edit only.
 * @example draftField({ key: 'size', field: 'height', label: 'Height', raw: '0.', error: '', disabled: false })
 */
export function draftField({
  key,
  label,
  field,
  raw,
  error,
  disabled,
}: {
  key: string
  label: string
  field: string
  raw: unknown
  error: unknown
  disabled: unknown
}): Part {
  return ui.group(
    key,
    [
      ui.group(
        'line',
        [
          ui.text('label', label),
          ui.control('input', {
            role: 'textbox',
            name: label,
            value: raw,
            disabled,
            description: error,
            outputs: { edit: ui.emit('edit', { field: ui.constant(field), raw: ui.event('raw') }) },
          }),
        ],
        { layout: ui.distribute('inline', 8) },
      ),
      ui.text('error', error, { role: 'status' }),
    ],
    { layout: ui.distribute('block', 2) },
  )
}

/**
 * Repeat a caller-supplied view with stable keys, preserving the row's actions.
 * @example recordList({ key: 'list', label: 'Events', items: ui.input('rows'), keyBy: ui.item('key'), row: ui.text('name', ui.item('name')) })
 */
export function recordList({
  key,
  label,
  items,
  keyBy,
  row,
}: {
  key: string
  label: string
  items: unknown
  keyBy: unknown
  row: Part
}): Part {
  return ui.group(
    key,
    [
      ui.text('title', label),
      ui.repeat('rows', { items, keyBy, layout: ui.distribute('block', 6) }, row),
    ],
    { layout: ui.distribute('block', 6) },
  )
}
