import * as spatial from 'everlight-engine/observation/analysis'

const v = spatial.select(spatial.input('v', { quantity: 'ratio', unit: 'normalized' }), { input: 'roi' })
const plan = spatial.compile(
  spatial.request(
    spatial.profile({
      ...spatial.contrast().outputs,
      histogram: spatial.histogram(
        v,
        Array.from({ length: 17 }, (_, i) => i / 16),
      ),
      graph: spatial.network(v, 0.5),
    }),
  ),
)

type Archive = ReturnType<typeof spatial.pack>
/** Opening two saved observations has no access to the source resolver. */
export function compareSpatialRecords(
  a: Archive,
  b: Archive,
  tolerance: number,
  canRead: () => boolean,
) {
  if (!canRead()) spatial.reject('authority')
  const left = spatial.unpack(a),
    right = spatial.unpack(b)
  if (left.schema !== 'spatial-descriptor' || right.schema !== 'spatial-descriptor')
    return spatial.reject('incompatible')
  const rows = spatial.rows(spatial.compare(left, right, { contrast: { tolerance } }))
  if (!canRead()) spatial.reject('authority')
  return rows
}

export type Surface = { h: spatial.Source; v: spatial.Source }
export type View = {
  generation: number
  region: spatial.Region
  descriptor: spatial.Descriptor
  map: readonly (number | null)[]
  weights?: readonly number[]
  target: number
  delta: number | null
}

/** Derived projections only inspect the selected, already authorized window. */
function selectedGrid(view: View): spatial.math.Grid {
  const [[x, y], [end, bottom]] = view.region
  const [dx, dy] = view.descriptor.context.v.context.step
  return {
    width: end - x,
    height: bottom - y,
    spacing: [dx, dy],
    weight: view.weights,
    values: Float64Array.from(view.map, (v) => v ?? 0),
    mask: Uint8Array.from(view.map, (v) => Number(v !== null)),
  }
}

export function spectrumView(view: View) {
  const grid = selectedGrid(view)
  const { width, height } = grid
  const w = 2 ** Math.floor(Math.log2(width)),
    h = 2 ** Math.floor(Math.log2(height))
  if (width !== w || height !== h) {
    const [[x, y]] = view.region
    const crop: spatial.Region = [
      [x, y],
      [x + w, y + h],
    ]
    return { state: 'need', reason: 'size', crop, w, h } as const
  }
  if (view.map.includes(null)) return { state: 'need', reason: 'mask' } as const
  if (view.weights?.some((n) => n !== view.weights![0]))
    return { state: 'need', reason: 'weight' } as const
  const { power, peaks, variance } = spatial.math.spectrum(grid)
  let max = 0
  for (const n of power) max = Math.max(max, n)
  return { state: 'ok', max, variance, peaks, power, spacing: grid.spacing } as const
}

export function vectorView(view: View) {
  const grid = selectedGrid(view)
  // The edge of a selection is not the boundary of a periodic source.
  const { x, y, magnitude } = spatial.math.gradient(grid, 'valid')
  const arrows = []
  let max = 0
  for (let i = 0; i < magnitude.values.length; i++)
    if (magnitude.mask[i] && magnitude.values[i] > 0) {
      max = Math.max(max, magnitude.values[i])
      arrows.push({ i, dx: x.values[i], dy: y.values[i], magnitude: magnitude.values[i] })
    }
  return { arrows, max }
}

/** Isolines of the piecewise constant cell field. Never join across invalid support. */
export function contourView(view: View) {
  const grid = selectedGrid(view)
  const { width, height } = grid
  return [0.25, 0.5, 0.75].map((level) => {
    const inside = spatial.math.threshold(grid, level)
    const segments: string[] = []
    for (let i = 0; i < inside.length; i++) {
      if (view.map[i] === null) continue
      const x = i % width,
        y = Math.floor(i / width)
      if (x + 1 < width && view.map[i + 1] !== null && inside[i] !== inside[i + 1])
        segments.push('M' + (x + 1) + ' ' + y + 'v1')
      if (y + 1 < height && view.map[i + width] !== null && inside[i] !== inside[i + width])
        segments.push('M' + x + ' ' + (y + 1) + 'h1')
    }
    return { level, segments: segments.length, path: segments.join('') }
  })
}

export function spatialProjection(
  { h, v }: Surface,
  publish: (frame: View | null) => void,
  settle?: (generation: number) => Promise<void>,
) {
  let generation = 0,
    current: View | null = null,
    pending: AbortController | undefined
  function invalidate() {
    generation++
    pending?.abort()
    current = null
    publish(null)
  }
  function guard() {
    h.guard()
    v.guard()
  }
  return {
    invalidate,
    detail() {
      try {
        guard()
      } catch (e) {
        invalidate()
        throw e
      }
      return current
    },
    async select(region: spatial.Region, target = 0) {
      invalidate()
      if (!plan.ok || !Number.isFinite(target)) throw Error('Invalid spatial plan')
      const request = generation
      pending = new AbortController()
      const result = await spatial.execute(plan.value, { h, v, roi: region }, { signal: pending.signal })
      if (request !== generation) return
      if (!result.ok) throw Error(result.error.code)
      const descriptor = result.value
      const feature = descriptor.features.contrast
      const lease = v.pin()
      let map, weights
      try {
        const window = lease.read(feature.region)
        map = Array.from(window.values, (x, i) => (window.validity[i] === 1 ? x : null))
        weights = window.weights ? Array.from(window.weights) : undefined
        lease.check()
      } finally {
        lease.release()
      }
      if (settle) await settle(request)
      if (request !== generation) return
      guard()
      current = {
        generation,
        descriptor,
        region: feature.region,
        map,
        weights,
        target,
        delta: feature.state === 'ok' && feature.value !== undefined ? feature.value - target : null,
      }
      publish(current)
    },
  }
}
