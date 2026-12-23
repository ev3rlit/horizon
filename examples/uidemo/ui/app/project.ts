import { z } from 'zod'
import { coast, composeDesign, type Design } from '../entities/design'
import { DeparturesBoard, StatStrip } from '../entities/signage'
import { OutlinedButton } from '../shared/Button'

// Only these optional controls are persisted by the demo. Additional project
// tokens and components can be supplied to composeDesign without a schema change.
export const customization = z.object({
  signal: z
    .string()
    .regex(/^#[a-f0-9]{6}$/i)
    .optional(),
  radius: z.number().int().min(0).max(22).optional(),
  outlined: z.boolean().optional(),
  timetable: z.boolean().optional(),
  strip: z.boolean().optional(),
})
export type Customization = z.infer<typeof customization>
// Keep small labels legible on the dark panels even with a custom dark swatch.
function accent(signal: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(signal.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return {
    '--signal': signal,
    '--on-signal': light < 0.18 ? 'white' : light < 0.23 ? 'black' : 'var(--carbon)',
    '--signal-text': light < 0.23 ? 'color-mix(in srgb, var(--signal), white 60%)' : 'var(--signal)',
  }
}
export function resolveDesign(options: Customization, base: Design = coast) {
  const { signal, radius, outlined, timetable, strip } = options
  return composeDesign(base, {
    tokens: {
      ...(signal && accent(signal)),
      ...(radius !== undefined && { '--corner': radius + 'px', '--control-radius': radius + 'px' }),
    },
    components: {
      ...(outlined && { Button: OutlinedButton }),
      ...(timetable && { Departure: DeparturesBoard }),
      ...(strip && { Stats: StatStrip }),
    },
  })
}
