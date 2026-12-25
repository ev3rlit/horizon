import { z } from 'zod'
import { walkData } from '../../../packages/engine/src/declarations'
import {
  block,
  compileController,
  controller,
  enclosure,
  obstacles,
  point,
  slide,
  space,
} from '../../../packages/engine/src/physics'
import { attempt, EngineFault, type Result } from '../../../packages/engine/src/result'
import { quantity } from '../../../packages/engine/src/units'

const axis = z.tuple([z.number(), z.number(), z.number()]).readonly()
const placement = z.object({ name: z.string(), p: axis, u: axis, v: axis, w: axis })
const survey = z.object({ x: z.number(), d: z.number(), width: z.number().positive() })
const sceneSchema = z.object({ items: z.array(placement), deck: survey })
export type Placement = z.infer<typeof placement>
export const visitorRadius = 0.26
const deckSpace = space('Deck', 'm')
const at = (x: number, d: number) => point(deckSpace, x, d)
const metres = quantity('m', visitorRadius)

// The walkable deck is narrower than the imprint field. Its d coordinate
// points down the corridor, opposite to world Z. A placed axis spans the
// full model width, including any rotation, scale or reflection.
function projectedDeck({ items, deck }: z.infer<typeof sceneSchema>) {
  const left = deck.x + 0.065,
    right = deck.x + deck.width - 0.067,
    start = deck.d,
    end = 46.43
  const rails = enclosure('Rails', at(left, start), at(right, end))
  const walls = []
  for (const [i, { p, u, v, w, name }] of items.entries()) {
    if (name === 'Shell' || name === 'Cornice') continue
    const half = (i: number) => (Math.abs(u[i]) + Math.abs(v[i]) + Math.abs(w[i])) * 0.5
    if (p[1] + half(1) < 0.18 || p[1] - half(1) > 1.83) continue
    const x0 = p[0] - half(0),
      x1 = p[0] + half(0),
      d0 = -p[2] - half(2),
      d1 = -p[2] + half(2)
    if (x1 < left || x0 > right || d1 < start || d0 > end) continue
    walls.push(block(name + '_' + i, at(x0, d0), at(x1, d1)))
  }
  return controller('Visitor', deckSpace, metres, slide(), rails, obstacles(walls))
}

// The viewer needs two scalar coordinates. Keep the complete, portable
// contact report available for headless replay and interaction rules.
function unbox<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
export function polarPassage(items: readonly Placement[], deck: z.infer<typeof survey>) {
  return attempt(
    () => {
      const input = { items, deck }
      walkData(input, { numbers: 'schema' })
      const plan = compileController(projectedDeck(sceneSchema.parse(input)))
      const trace = (x: number, d: number, dx: number, dd: number) =>
        plan.move(at(x, d), at(x + dx, d + dd))
      return {
        plan,
        trace,
        open: (x: number, d: number) => unbox(plan.open(at(x, d))),
        move: (x: number, d: number, dx: number, dd: number) => {
          const { position } = unbox(trace(x, d, dx, dd))
          return { x: position.x, d: position.z }
        },
      }
    },
    'compile',
    'polar.passage',
  )
}
