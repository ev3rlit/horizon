import * as z from 'zod'

const token = '[A-Za-z][A-Za-z0-9_-]{0,63}'
export const id = z.string().regex(new RegExp('^' + token + '$'))

/** An entity, optional component, and at most 32 field tokens. Three
 * suffix groups keep nested repetitions within Go's regexp limit. */
export function qualifiedId(minimumSuffixes: 0 | 1) {
  const suffix = '(?:[.]' + token + ')'
  const tail = suffix + '{' + minimumSuffixes + ',11}' + (suffix + '{0,11}').repeat(2)
  return z.string().regex(new RegExp('^' + token + tail + '$'))
}
