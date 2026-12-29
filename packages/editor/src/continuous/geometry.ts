/** Shared, metre-based geometry of the two editable passage instances. */
export const centers = { east: 0, west: -10 } as const
export type Wing = keyof typeof centers
export const cartSize = [3, 2, 1] as const
type Triple = readonly [number, number, number]
export type Block = Readonly<{
  id: string
  wing: Wing
  part: 'left' | 'right' | 'top'
  center: Triple
  size: Triple
}>

/** Project opening widths in mm into world-space solids used by both hosts. */
export function doorBlocks(widths: Readonly<Record<Wing, number>>): readonly Block[] {
  const blocks: Block[] = []
  for (const wing of ['east', 'west'] as const) {
    const width = widths[wing]
    if (!Number.isSafeInteger(width) || width <= 0 || width >= 8000)
      throw new RangeError('invalid-opening')
    const center = centers[wing]
    const inside = width / 2000
    for (const part of ['left', 'right'] as const) {
      const sign = part === 'left' ? -1 : 1
      blocks.push({
        id: `${wing}.${part}`,
        wing,
        part,
        center: [center + (sign * (4 + inside)) / 2, 1.5, 0],
        size: [4 - inside, 3, 0.8],
      })
    }
    blocks.push({
      id: `${wing}.top`,
      wing,
      part: 'top',
      center: [center, 3.5, 0],
      size: [8, 1, 0.8],
    })
  }
  return blocks
}
