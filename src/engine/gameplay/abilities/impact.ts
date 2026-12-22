import { freeze } from '../../declarations.js'
import { cast, contribution } from './authoring.js'
import { query } from './tags.js'

/** Shared, inspectable contact rule. The host selects a body, supplies
 * a signed change and optionally attaches point, normal and source data.
 * The cast rechecks protection at acceptance and again on application. */
export const impact = freeze({
  definitions: [
    contribution(
      'Impact.Damage',
      'Health',
      { kind: 'SetByCaller', tag: 'Impact.Change', maximum: 0 },
      {
        assetTags: ['Damage.Contact'],
        requirements: query({ op: 'None', tags: ['State.Invulnerable'] }),
        cue: 'Impact.Contact',
      },
    ),
    cast(
      'Impact',
      {
        assetTags: ['Attack.Contact'],
        targetRequirements: query({ op: 'None', tags: ['State.Invulnerable'] }),
      },
      { op: 'apply', effect: 'Impact.Damage', to: 'target' },
    ),
  ],
})
