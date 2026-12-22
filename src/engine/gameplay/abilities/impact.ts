import { freeze } from '../../declarations.js'
import { impact as recipe } from '../spells/impact.js'
import { inspect } from '../spells/library.js'

// Keep the original public fragment and its inferred definition types.
const { effects, definition } = inspect(recipe)
export const impact = freeze({ definitions: [...effects, definition] })
