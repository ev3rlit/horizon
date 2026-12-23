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
export function resolveDesign(options: Customization, base: Design = coast) {
  const { signal, radius, outlined, timetable, strip } = options
  return composeDesign(base, {
    tokens: {
      ...(signal && { '--signal': signal }),
      ...(radius !== undefined && { '--corner': radius + 'px', '--control-radius': radius + 'px' }),
    },
    components: {
      ...(outlined && { Button: OutlinedButton }),
      ...(timetable && { Departure: DeparturesBoard }),
      ...(strip && { Stats: StatStrip }),
    },
  })
}
