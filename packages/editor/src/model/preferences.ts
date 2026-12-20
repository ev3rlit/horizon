import { z } from 'zod'
import { attempt } from '../../../../src/engine/result'
const format = z.strictObject({
  kind: z.literal('everlight.preferences'),
  version: z.literal(1),
  snap: z.boolean(),
  miniMap: z.boolean(),
})
export type Preferences = z.infer<typeof format>
export const personal: Preferences = {
  kind: 'everlight.preferences',
  version: 1,
  snap: true,
  miniMap: false,
}
export function restorePreferences(input: unknown) {
  return attempt(() => format.parse(input), 'validation', 'preferences.invalid')
}
