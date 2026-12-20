import { referenceSchema, ref } from './core.js'
import { related } from './core-rules.js'
import { componentLocation } from './component-authoring.js'
import { entityId } from './program.js'
import { reject } from './protocol.js'

export const fieldOptions = {
  via: entityId.describe('Relation to a component on another entity').optional(),
  path: referenceSchema.shape.path
    .describe('JSON array of field names below the component, e.g. ["current"]')
    .meta({ examples: [['current']] }),
}

// A dotted operand begins with an entity. Local refs and relation targets
// keep the component separate from its optional array of field tokens.
export function fieldOperand(
  operand: string,
  { via, path }: { via?: string; path?: string[] },
  at = ['arguments', 'operand'],
) {
  const target = componentLocation(operand, via, at)
  if (!path) return target
  if (target.path)
    reject('input.conflict', ['arguments', 'path'], '주소와 --path 중 한 곳에만 필드 경로를 지정하세요.')
  if (target.kind === 'related') return related(target.relation, target.component, ...path)
  return target.entity ? ref(target.entity, target.component, ...path) : ref(target.component, path)
}
