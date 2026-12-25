import reference from '../../../docs/references/polar-relay-r4.json' with { type: 'json' }
import type { Primary } from '../../../examples/studio/polar-relay/reference/primary'

export const tolerance = 0.03
type Point = [number, number]
type Mask = Pick<Primary, 'width' | 'height' | 'groups' | 'names'>

// Regress across the visible rail caps. The supporting lines, not a chosen
// endpoint on the walkway or the direction of the camera, determine the VP.
function fit(values: number[][]) {
  const n = values.length
  if (n < 2) throw new Error('Missing rail samples')
  let sx = 0,
    sy = 0,
    xx = 0,
    xy = 0
  for (const [x, y] of values) {
    sx += x
    sy += y
    xx += x * x
    xy += x * y
  }
  const slope = (n * xy - sx * sy) / (n * xx - sx * sx)
  return { slope, offset: (sy - slope * sx) / n }
}

function crossing({ width, height, groups, names }: Mask): Point {
  const left = names.indexOf('port-rail'),
    right = names.indexOf('starboard-rail')
  const a: number[][] = [],
    b: number[][] = []
  for (let x = 0; x < width; x++) {
    let sum = 0,
      count = 0
    for (let y = 0; y < height; y++)
      if (groups[y * width + x] === left) {
        sum += y + 0.5
        count++
      }
    if (count) a.push([x + 0.5, sum / count])
  }
  for (let y = 0; y < height; y++) {
    let sum = 0,
      count = 0
    for (let x = 0; x < width; x++)
      if (groups[y * width + x] === right) {
        sum += x + 0.5
        count++
      }
    if (count) b.push([y + 0.5, sum / count])
  }
  if (a.length < width * 0.2 || b.length < height * 0.2)
    throw new Error('Insufficient visible rail length')
  const l = fit(a),
    r = fit(b)
  const x = (r.offset + r.slope * l.offset) / (1 - r.slope * l.slope)
  return [x, l.offset + l.slope * x]
}

function deckIoU({ width, height, groups, names }: Mask) {
  const id = names.indexOf('deck'),
    hull = reference.deckOutline
  let union = 0,
    intersection = 0
  for (let y = 0; y < height; y++) {
    const cuts: number[] = []
    for (let i = 0; i < hull.length; i++) {
      const [a, b] = hull[i],
        [c, d] = hull[(i + 1) % hull.length]
      if (b > y + 0.5 !== d > y + 0.5) cuts.push(a + ((y + 0.5 - b) * (c - a)) / (d - b))
    }
    cuts.sort((a, b) => a - b)
    let k = 0
    for (let x = 0; x < width; x++) {
      while (k < cuts.length && x + 0.5 >= cuts[k]) k++
      const inside = (k & 1) === 1,
        visible = groups[y * width + x] === id
      if (inside || visible) union++
      if (inside && visible) intersection++
    }
  }
  return intersection / union
}

export type Comparison = ReturnType<typeof measure>

export function measure(mask: Mask) {
  const { width, height, groups, names } = mask
  if (width !== reference.width || height !== reference.height || groups.length !== width * height)
    throw new Error('Comparison requires the uncropped 1620 × 929 frame')
  if (names[0] !== 'sky' || new Set(names).size !== names.length)
    throw new Error('Invalid or duplicate group labels')
  const points: {
    name: string
    kind: string
    target: number[]
    actual: Point
    delta: Point
    pass: boolean
  }[] = []
  function add(name: string, kind: string, target: number[], actual: Point) {
    if (!actual.every(Number.isFinite)) throw new Error('No visible measurement for ' + name)
    const dx = actual[0] - target[0],
      dy = actual[1] - target[1]
    const pass = Math.abs(dx) <= width * tolerance && Math.abs(dy) <= height * tolerance
    points.push({ name, kind, target, actual, delta: [dx, dy], pass })
  }
  const bounds = names.map(() => [width, height, -1, -1])
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) {
      const box = bounds[groups[i]]
      if (!box) throw new Error('Unknown group at pixel ' + i)
      box[0] = Math.min(box[0], x)
      box[1] = Math.min(box[1], y)
      box[2] = Math.max(box[2], x)
      box[3] = Math.max(box[3], y)
    }
  for (const [name, target] of Object.entries(reference.centres)) {
    const box = bounds[names.indexOf(name)]
    if (!box || box[2] < 0) throw new Error('Invisible landmark ' + name)
    const [x0, y0, x1, y1] = box
    add(name, 'centre', target, [(x0 + x1 + 1) / 2, (y0 + y1 + 1) / 2])
  }
  for (const kind of ['topEdges', 'bottomEdges', 'rightEdges'] as const) {
    for (const [name, locations] of Object.entries(reference[kind])) {
      const id = names.indexOf(name)
      for (const target of locations) {
        const [x, y] = target
        const vertical = kind !== 'rightEdges',
          size = vertical ? height : width
        let edge = NaN
        for (let i = 0; i < size; i++) {
          const k = kind === 'topEdges' ? i : size - 1 - i
          if (groups[vertical ? k * width + x : y * width + k] === id) {
            edge = k + 0.5
            break
          }
        }
        add(name, kind, target, vertical ? [x, edge] : [edge, y])
      }
    }
  }
  const vp = crossing(mask)
  add('vanishing-point', 'crossing', reference.vanishingPoint, vp)
  const maxPixels = [0, 1].map((k) => Math.max(...points.map((p) => Math.abs(p.delta[k]))))
  const overlap = deckIoU(mask)
  // Keep the initial approximate brief as a separate gate, including its
  // original horizon estimate, even after calibrating against the image.
  const lamp = points.find((p) => p.name === 'work-lamp')!.actual
  const brief = [
    [lamp[0] / width - 0.35, lamp[1] / height - 0.46],
    [vp[0] / width - 0.47, vp[1] / height - 0.59],
  ]
  const briefPass = brief.flat().every((d) => Math.abs(d) <= tolerance)
  return {
    pass: points.every((p) => p.pass) && briefPass && overlap >= 0.95,
    width,
    height,
    tolerance,
    maxPixels,
    maxFraction: [maxPixels[0] / width, maxPixels[1] / height],
    deckIoU: overlap,
    brief,
    briefPass,
    points,
  }
}
