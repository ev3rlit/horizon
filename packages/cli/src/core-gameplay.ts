import { z } from 'zod'
import { expressionSchema } from '../../../src/engine/composition/index.js'

// A gameplay column may point to the owner, a named entity or a relation.
// A general calculation is valid as a price but cannot identify a column.
export const gameplayColumn = expressionSchema.transform((value, ctx) => {
  if (typeof value !== 'number' && (value.kind === 'ref' || value.kind === 'related')) return value
  ctx.addIssue({ code: 'custom', message: '컴포넌트를 가리키는 ref 또는 related 식이 필요합니다.' })
  return z.NEVER
})

// Gameplay builders produce ordinary engine effects. Their compiled use
// requires no feature registration or CLI-specific runtime.
export {
  ability,
  cooldown,
  damage,
  spend,
  ready,
  affords,
  remainingTicks,
} from '../../../src/engine/gameplay/index.js'
