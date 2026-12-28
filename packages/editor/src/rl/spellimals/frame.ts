import { z } from 'zod'
import type { GameFrame } from '../../../../../examples/spellimals/learning/frame'
import { elements } from '../../../../../examples/spellimals/spell'
import { species } from '../../../../../examples/spellimals/species'
import type { WorldFrame } from '../client'

const number = z.number()
const position = z.object({ x: number, y: number, z: number })
const side = z.enum(['dawn', 'dusk'])
const element = z.enum(elements)
const game = z.object({
  seed: z.uint32(),
  frame: z.int().min(0).max(2100),
  round: z.int().min(1).max(5),
  outcome: z.enum(['dawn', 'dusk', 'draw']).optional(),
  fighters: z
    .array(
      z
        .object({
          x: number,
          z: number,
          name: z.string().max(128),
          kind: z.custom<keyof typeof species>(
            (k) => typeof k === 'string' && Object.hasOwn(species, k),
          ),
          coat: z.uint32(),
          side,
          size: number.positive(),
          heading: number,
          wave: number,
          steps: number,
          hp: number,
          maxHp: number.positive(),
          charge: number,
          fallen: number,
          lastCast: number,
          lastHit: number,
          elite: z.boolean(),
        })
        .refine((u) => u.coat < species[u.kind].coats.length),
    )
    .min(2)
    .max(12),
  missiles: z
    .array(position.extend({ id: z.uint32(), previous: position, element, side, radius: number }))
    .max(640),
  fields: z.array(z.object({ center: position, radius: number, element })).max(640),
  events: z
    .array(
      z.object({
        kind: z.enum([
          'skill',
          'cast',
          'beam',
          'link',
          'hit',
          'heal',
          'fall',
          'burst',
          'clash',
          'ward',
          'pulse',
          'split',
        ]),
        source: number,
        ward: z.enum(['apply', 'absorb', 'break']).optional(),
        elements: z.array(element),
        element,
        from: position,
        to: position,
        amount: number,
        unit: number,
      }),
    )
    .max(4096),
})
export function readFrame(frame: WorldFrame): GameFrame {
  const scene = game.parse(frame.scene)
  if (scene.round !== frame.decision + 1) throw Error('스텝과 전투가 일치하지 않습니다.')
  return scene
}
