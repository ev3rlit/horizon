import { z } from 'zod'
import { interval } from './interval'
import { byKey, follow, rows, type Catalogs } from '../packages/engine/src/game-data'
import {
  bounds,
  component,
  defineFeature,
  derive,
  divide,
  emit,
  entity,
  event,
  game,
  matching,
  payload,
  ref,
  related,
  relation,
  rule,
  sequence,
  set,
  system,
  when,
} from '../packages/engine/src/composition/dsl'
import type { Expression } from '../packages/engine/src/composition/schema'

// Order matches the controls. Shape and contact response come from the catalog.
export const brushes = ['boot', 'tire', 'ellipse'] as const
export const cellSize = 0.004
const limits = bounds(50, 4000)
export const forceSchema = z.number().min(limits.min).max(limits.max).default(790)
const brushId = z.enum(brushes)
const extent = z
  .number()
  .min(3 * cellSize)
  .max(1)
const coordinate = z.number().min(-1.02).max(1.02)
export const brushSchema = z
  .strictObject({
    id: brushId,
    width: extent,
    length: extent,
    dwell: interval,
    speed: z.number().min(0.01).max(50),
    stride: z.number().min(0).max(1),
    offset: z.number().min(0).max(0.5),
  })
  .refine((v) => (v.id === 'boot' ? v.stride >= 3 * cellSize : v.stride === 0), {
    message: 'Boot samples require a positive stride. Sweeps use zero.',
    path: ['stride'],
  })
  .refine((v) => v.offset <= v.length / 2, {
    message: 'The probe must be inside the contact.',
    path: ['offset'],
  })

export const strokeSchema = z
  .strictObject({
    id: z.string().min(1),
    brushId,
    x: coordinate,
    z: coordinate,
    yaw: z.number(),
    right: z.boolean(),
    fromX: coordinate.nullable(),
    fromZ: coordinate.nullable(),
  })
  .refine((v) => (v.fromX === null) === (v.fromZ === null), {
    message: 'A sweep requires both coordinates.',
    path: ['fromZ'],
  })
  .refine((v) => v.fromX === null || v.x !== v.fromX || v.z !== v.fromZ, {
    message: 'A sweep must travel a positive distance.',
    path: ['fromX'],
  })

const tool = defineFeature(brushSchema, ({ id, width, length, dwell, speed, stride, offset }) =>
  entity(
    id,
    relation('source', 'Press'),
    derive('load', related('source', 'force')),
    component('width', width),
    component('length', length),
    component('dwell', dwell),
    component('speed', speed),
    component('stride', stride),
    component('offset', offset),
    component('contactTime', 0, bounds(0, 86400)),
  ),
)
function stamp(name: string, time: Expression) {
  return rule(name, when(event(name), sequence(set('contactTime', time), emit('imprint', ref('load')))))
}

/** The same measured load drives all three materials. Only the input adapter
 * has to know where the user touched the surface. */
export function contactLab(data: Catalogs, initialForce?: number) {
  return game(
    entity(
      'Press',
      component('force', forceSchema.parse(initialForce), limits),
      when(event('force'), set('force', payload())),
    ),
    data.expand(rows('brushes'), tool.declaration),
    system(
      'Contact',
      matching('dwell', 'speed', 'load', 'contactTime'),
      stamp('tap', ref('dwell')),
      stamp('hold', payload()),
      stamp('drag', divide(payload(), ref('speed'))),
    ),
  )
}
export function strokes(data: Catalogs, brush: (typeof brushes)[number]) {
  const examples = data.expand(follow(byKey('brushes', brush), 'Strokes'), strokeSchema)
  if (!examples.length) throw Error('brushes[' + brush + '] · 접촉 예시가 필요합니다.')
  return examples
}
