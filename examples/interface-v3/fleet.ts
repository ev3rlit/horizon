/** A third project composes consumer-owned tools with the published foundation. */
import { ui } from 'everlight-engine/ui'
import { tools } from '@everlight/foundation/tools'
import { relay } from './relay.js'

export const segmented = ui.derive(
  ui.ref('everlight', 'meter', 1),
  { kind: 'widget', id: 'segmented', version: 1 },
  ui.replace(['body', 'fill'], ui.ref('relay', 'ticks', 1)),
)
export const segmentedStatus = ui.derive(
  ui.ref('everlight', 'durability', 1),
  { kind: 'widget', id: 'segmentedStatus', version: 1 },
  ui.replace(['body', 'display'], ui.ref('fleet', 'segmented', 1)),
)
export const workspace = ui.workspace({
  id: 'workspace',
  version: 1,
  inputs: { a: { type: 'range' }, b: { type: 'range' } },
  outputs: { inspect: { type: 'record' } },
  body: ui.use(
    'panel',
    ui.ref('everlight', 'comparison', 1),
    { a: ui.input('a'), b: ui.input('b') },
    { inspect: ui.emit('inspect') },
  ),
  placements: ['left', 'right', 'hud', 'world'].map((key, n) =>
    ui.place(
      key,
      ui.use(
        'vehicle',
        ui.ref('everlight', 'durability', 1),
        {
          title: ui.constant(n === 1 ? 'B' : 'A'),
          amount: ui.input(n === 1 ? 'b' : 'a'),
        },
        { inspect: ui.emit('inspect', { id: ui.constant(n === 1 ? 'B' : 'A') }) },
      ),
      n === 3 ? 'marker' : n === 2 ? 'hud' : 'editor',
      { overrides: { width: n === 3 ? 120 : 240 }, anchor: { id: n === 1 ? 'B' : 'A' } },
    ),
  ),
})
export const catalog = { ...tools, ...relay, fleet: [segmented, segmentedStatus, workspace] }
export const releases = { everlight: '1.0.0', relay: '1.0.0', fleet: '1.0.0' }
export const sample = {
  a: { current: 75, max: 100, unit: 'durability' },
  b: { current: 30, max: 60, unit: 'durability' },
}
