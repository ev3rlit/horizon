import type { Evaluation } from '../ir/execution-record'
import type { Box, ResourceSize, ScheduledFrame } from './types'
import type { Plan } from '../ir/types'
type Footprint = Evaluation['samples'][number]['footprint']
type Axis = readonly [start: number, length: number]
type Extent = Extract<ResourceSize, { kind: 'texture' }>

/** Map an output interval to a conservative input interval. Separate the two
 * edges of a repeating texture. Padding a border never asks for an invalid texel. */
function spans(
  start: number,
  count: number,
  size: number,
  step: number,
  shift: number,
  halo: number,
  edge: 'clamp' | 'repeat' | 'border',
): Axis[] {
  if (count <= 0) return []
  let a = start * step + shift - halo
  let b = (start + count - 1) * step + shift + halo + 1
  if (![a, b, b - a].every(Number.isSafeInteger)) return [[0, size]]
  if (edge === 'repeat') {
    const width = b - a
    if (width >= size) return [[0, size]]
    a = ((a % size) + size) % size
    return a + width <= size
      ? [[a, width]]
      : [
          [a, size - a],
          [0, a + width - size],
        ]
  }
  if (edge === 'clamp') {
    a = Math.min(size - 1, a)
    b = Math.max(1, b)
  }
  a = Math.max(a, 0)
  b = Math.min(b, size)
  return b > a ? [[a, b - a]] : []
}
export function requiredInput(box: Box | null, size: Extent, rule?: Footprint): Box[] {
  const { width, height, depth } = size
  if (box && (box.width === 0 || box.height === 0 || box.depth === 0)) return []
  if (!box || rule?.kind !== 'grid') return [{ x: 0, y: 0, z: 0, width, height, depth }]
  const { step, shift, halo, edge } = rule
  const xs = spans(box.x, box.width, width, step[0], shift[0], halo[0], edge)
  const ys = spans(box.y, box.height, height, step[1], shift[1], halo[1], edge)
  return ys.flatMap(([y, h]) => xs.map(([x, w]) => ({ x, y, z: 0, width: w, height: h, depth })))
}

/** Keep activation, exact copy and history identity with the demand. Never infer
 * projection bounds, mip footprints or a valid history from a pass name. */
export function traceDemands(plan: Plan, frame: ScheduledFrame) {
  return frame.steps.map((s, index) => {
    if (s.kind !== 'pass') return { index, ...s }
    const item = plan.passes[s.index]
    const evaluation = item.pass.evaluation
    return {
      index,
      kind: s.kind,
      pass: s.pass,
      captured: s.captured,
      region: s.region,
      writes: s.writes,
      depth: s.depth,
      sources: s.sources,
      reads: s.reads.map((r, i) => {
        if (!r) return null
        const read = item.reads[i].read
        const size = frame.sizes[r.resource]
        const footprint = evaluation?.samples.find((sample) => sample.read === read.as)?.footprint
        return {
          ...r,
          as: read.as,
          ...(size?.kind === 'texture' && {
            regions: requiredInput(s.region, size, r.scale === 1 && !read.mip ? footprint : undefined),
          }),
        }
      }),
    }
  })
}
