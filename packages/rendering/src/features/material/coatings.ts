import { z } from 'zod'
import { materialName } from './source'
import { maskDimension, maskRatio } from './image-channel'
import { materialStrokeSchema, paintMaterialMask, type MaterialStroke } from './painting'
import { filterMaterialMask, materialImageStepSchema, type MaterialImageStep } from './image-filter'
import { fail } from '../../ir/fault'

/** A local coverage chart is independent of the UV set and tiling of both materials. */
export type MaterialCoat<Id extends string = string> = Readonly<{
  top: Id
  amount: number
  follow: number
  strokes: readonly MaterialStroke[]
  filters?: readonly MaterialImageStep[]
}>
export const materialCoatSchema = z.strictObject({
  top: materialName,
  amount: maskRatio,
  follow: maskRatio,
  strokes: z.array(materialStrokeSchema).max(65536),
  filters: z.array(materialImageStepSchema).max(128).optional(),
})

/** Compile ordered, reusable local coats to normalized coverage planes. Material IDs
 * refer to separately sampled surfaces. Keep editable amounts out of the shared masks. */
export function compileMaterialCoats<Id extends string>(
  declarations: Readonly<Record<string, readonly MaterialCoat<Id>[]>>,
  sources: readonly Id[],
  size = 64,
) {
  maskDimension.parse(size)
  const planes: Uint8Array[] = []
  const slots = new Map<string, number>()
  const indices = new Map(sources.map((id, index) => [id, index]))
  if (indices.size !== sources.length)
    fail('material.coat', ['sources'], 'Coating sources must be unique')
  const stacks = Object.fromEntries(
    Object.entries(declarations).map(
      ([key, stack]) =>
        [
          key,
          stack.map((entry, index) => {
            const { strokes, filters = [], amount, follow } = materialCoatSchema.parse(entry)
            const top = indices.get(entry.top)
            if (top === undefined)
              return fail('material.coat', [key, index, 'top'], 'Missing coating source')
            const signature = JSON.stringify([strokes, filters])
            let mask = slots.get(signature)
            if (mask === undefined) {
              mask = planes.length
              const brush = paintMaterialMask(size, size, strokes)
              const coverage = filters.length ? filterMaterialMask(size, size, brush, filters) : brush
              planes.push(
                Uint8Array.from(coverage, (x) => Math.round(Math.min(1, Math.max(0, x)) * 255)),
              )
              slots.set(signature, mask)
            }
            return { mask, top, amount, follow }
          }),
        ] as const,
    ),
  )
  return { size, planes, stacks }
}
