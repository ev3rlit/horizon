import { openModelSource, type SolidPart } from '../../packages/engine/src/modeling/index.js'
import { EngineFault } from '../../packages/engine/src/result.js'
import { armorSource } from './armor.js'

/** B01. The bore passes between the plates even at their widest setting. */
export function crateSource(width = 10) {
  const panels = armorSource('edited', width)
  return {
    ...panels,
    id: 'industrialCrate',
    program: {
      version: 1,
      compose: [
        ...panels.program.compose,
        {
          use: 'solid.boxBoolean@1',
          options: {
            id: 'casing',
            operation: 'difference',
            left: { center: [0, -4, 0], size: [24, 4, 9] },
            right: { center: [0, -4, 0], size: [1.2, 6, 4] },
          },
        },
      ],
    },
    outputs: [...panels.outputs, 'casing'],
  }
}

export function industrialCrate(width: number): readonly SolidPart[] {
  const result = openModelSource(crateSource(width))
  if (!result.ok) throw new EngineFault(result.error)
  return result.value.parts
}
