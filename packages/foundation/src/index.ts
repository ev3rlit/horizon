/**
 * Everlight design system. Each component is an editable public UI definition.
 * @module
 */
import { ui, type Definition, type Part, type Ports } from 'everlight-engine/ui'
import { inputs, math } from 'everlight-engine/operation'
import { z } from 'zod'

export const day = {
  ink: '#17202b',
  surface: '#fafbfc',
  accent: '#135577',
  track: '#d5dbe0',
  focus: '#02709f',
  gap: 8,
  duration: 100,
  font: '15px system-ui',
  number: '15px monospace',
  edge: 4,
}
export const night = {
  ...day,
  ink: '#f3f5f6',
  surface: '#15191e',
  accent: '#9bd3e2',
  track: '#333b43',
  focus: '#cae7ff',
}
export const tokens = ui.define({ kind: 'tokens', id: 'palette', version: 1, tokens: day })
const widget = (id: string, inputs: Ports, body: Part, outputs: Ports = {}) =>
  ui.define({ kind: 'widget', id, version: 1, inputs, body, outputs, context: day })
const message = { type: 'message' }
const event = { type: 'record' }
const fillInputs = { ratio: { type: 'ratio' } }
const ref = (id: string) => ui.ref('everlight', id, 1)
export const fill = widget(
  'fill',
  fillInputs,
  ui.rect('level', { coverage: ui.input('ratio'), style: { color: ui.context('accent') } }),
)
const { current, max, min } = inputs({ current: z.number(), max: z.number(), min: z.number() })
const ratio = ui.compute(math.divide(math.subtract(current, min), math.subtract(max, min)), {
  current: ui.input('amount', 'current'),
  max: ui.input('amount', 'max'),
  min: ui.input('amount', 'min'),
})
export const meter = widget(
  'meter',
  { title: message, amount: { type: 'range' } },
  ui.group(
    'body',
    [
      ui.rect('track', { style: { color: ui.context('track') } }),
      ui.slot('fill', { inputs: fillInputs, decorative: true }, ui.use('paint', ref('fill'), { ratio })),
    ],
    {
      role: 'meter',
      name: ui.input('title'),
      value: ui.input('amount', 'current'),
      min: ui.input('amount', 'min'),
      max: ui.input('amount', 'max'),
      style: { color: ui.context('accent') },
    },
  ),
)
export const button = widget(
  'button',
  { label: message, disabled: { type: 'boolean', default: false } },
  ui.control('press', {
    role: 'button',
    name: ui.input('label'),
    disabled: ui.input('disabled'),
    outputs: { activate: ui.emit('activate') },
  }),
  { activate: event },
)

/** Publish a numeric editor whose local draft never writes to its caller on cancel. */
export function numeric(id: string, role: 'slider' | 'spinbutton') {
  return ui.define({
    kind: 'widget',
    id,
    version: 1,
    inputs: {
      label: message,
      confirmed: { type: 'number' },
      min: { type: 'number', default: 0 },
      max: { type: 'number', default: 100 },
    },
    outputs: { change: event },
    state: { draft: ui.input('confirmed') },
    rules: [
      { id: 'adjust', on: 'preview', set: { draft: ui.event('value') } },
      { id: 'apply', on: 'commit', emit: { port: 'change', args: { value: ui.state('draft') } } },
      { id: 'reset', on: 'cancel', set: { draft: ui.input('confirmed') } },
    ],
    body: ui.control('field', {
      role,
      name: ui.input('label'),
      value: ui.state('draft'),
      min: ui.input('min'),
      max: ui.input('max'),
      outputs: { preview: { on: 'preview' }, commit: { on: 'commit' }, cancel: { on: 'cancel' } },
    }),
  })
}
const toggle = (role: string, type: string, kind = 'commit') =>
  widget(
    role,
    { label: message, value: { type } },
    ui.control('input', {
      role,
      name: ui.input('label'),
      value: ui.input('value'),
      outputs: { [kind]: ui.emit('change') },
    }),
    { change: event },
  )
const label = widget(
  'label',
  { text: message },
  ui.text('content', ui.input('text'), {
    style: { color: ui.context('ink'), font: ui.context('font') },
  }),
)
export const components: readonly Definition[] = [
  tokens,
  fill,
  meter,
  button,
  label,
  numeric('slider', 'slider'),
  numeric('numeric', 'spinbutton'),
  toggle('switch', 'boolean'),
  toggle('checkbox', 'boolean'),
  toggle('textbox', 'string'),
  widget(
    'select',
    { label: message, value: { type: 'string' }, choices: { type: 'list' } },
    ui.control('choice', {
      role: 'combobox',
      name: ui.input('label'),
      value: ui.input('value'),
      choices: ui.input('choices'),
      outputs: { commit: ui.emit('change') },
    }),
    { change: event },
  ),
  widget(
    'image',
    { label: message, src: { type: 'string' } },
    ui.image('image', { name: ui.input('label'), src: ui.input('src') }),
  ),
  widget(
    'icon',
    { label: message, points: { type: 'list' } },
    ui.icon('icon', { name: ui.input('label'), points: ui.input('points') }),
  ),
  widget('tooltip', { label: message }, ui.text('tip', ui.input('label'), { role: 'tooltip' })),
  widget(
    'list',
    { items: { type: 'list' } },
    ui.repeat(
      'list',
      { items: ui.input('items'), keyBy: ui.item('id'), layout: ui.distribute('block', 4) },
      ui.control('choose', {
        role: 'button',
        name: ui.item('name'),
        outputs: { activate: ui.emit('select', { id: ui.item('id') }) },
      }),
    ),
    { select: event },
  ),
  widget(
    'dialog',
    { title: message, close: message },
    ui.group(
      'body',
      [
        ui.control('dismiss', {
          role: 'button',
          name: ui.input('close'),
          modal: 'body',
          outputs: { activate: ui.emit('dismiss') },
        }),
      ],
      { role: 'dialog', name: ui.input('title') },
    ),
    { dismiss: event },
  ),
]
export const foundation = { everlight: components }
