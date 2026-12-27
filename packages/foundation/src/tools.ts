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
