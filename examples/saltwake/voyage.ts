import {
  command,
  confirmed,
  flow,
  input,
  layer,
  on,
  open,
  screen,
  start,
  submit,
} from 'everlight-engine/ui'
import { z } from 'zod'
import { lanes, reefs } from './content'
import { orderSchema } from './game'

/** What the player pointed at. The window decides which order to draft. */
const targetSchema = z.union([
  z.strictObject({
    spot: z
      .int()
      .min(0)
      .max(reefs.length - 1),
  }),
  z.strictObject({ lane: z.enum(lanes) }),
])
export type Target = z.infer<typeof targetSchema>
export const types = { Target: targetSchema, Order: orderSchema }

export const ordering = flow(
  screen('Order', { layer: 'order', params: 'Target', result: 'Order' }),
  input('TargetSelected', 'Target'),
  command('order', 'Order'),
  on('InspectTarget', 'TargetSelected', open('Order')),
  on('PlaceOrder', confirmed('Order'), submit('order')),
)
export const guidance = flow(
  screen('Guide', { layer: 'help' }),
  input('GuideRequested'),
  on('ReadGuide', 'GuideRequested', open('Guide')),
)
// The chart stays reachable beside an order, so another reef can be chosen.
// Both windows hold the tide. Closing them never resumes a paused voyage.
export const voyage = flow(
  layer('chart', { order: 0 }),
  layer('order', { order: 10, hold: true }),
  layer('help', { order: 20, input: 'exclusive', hold: true }),
  screen('Chart', { layer: 'chart' }),
  start('Chart'),
  ordering,
  guidance,
)
