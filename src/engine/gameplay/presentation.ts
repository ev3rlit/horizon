// Renderer-independent policy. Metrics come from a presentation snapshot,
// never from a clock or the game's random stream.
export type Policy<M extends string, L extends string> = {
  weights: Readonly<Record<M, number>>
  start: number
  end: number
  layers: Readonly<Record<L, { priority: number; minimum: number }>>
}

const unit = (n: number) => Math.min(1, Math.max(0, n))

export function define<M extends string, L extends string>(policy: Policy<M, L>): Policy<M, L> {
  const { start, end, weights, layers } = policy
  if (!Number.isFinite(start) || start < 0 || !Number.isFinite(end) || end <= start)
    throw new RangeError('Expected 0 <= start < end')
  for (const key in weights)
    if (!Number.isFinite(weights[key]) || weights[key] < 0) throw new RangeError('Invalid weight ' + key)
  for (const key in layers) {
    const { minimum, priority } = layers[key]
    if (unit(minimum) !== minimum || !Number.isFinite(priority)) throw new RangeError('Invalid layer ' + key)
  }
  return policy
}

export function evaluate<M extends string, L extends string>(
  policy: Policy<M, L>,
  metrics: Readonly<Record<M, number>>,
  adaptive = true,
) {
  let load = 0
  for (const key in policy.weights) {
    const value = metrics[key]
    if (!Number.isFinite(value) || value < 0) throw new RangeError('Invalid metric ' + key)
    load += value * policy.weights[key]
  }
  const density = unit((load - policy.start) / (policy.end - policy.start))
  const detail = adaptive ? (1 - density) ** 2 : 1
  return {
    density,
    intensity(layer: L) {
      const { minimum } = policy.layers[layer]
      return minimum + (1 - minimum) * detail
    },
    // Stable for ties. Only optional, transient cues compete for this budget.
    select<T>(cues: readonly T[], layer: (cue: T) => L, limit: number): T[] {
      if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Invalid cue limit')
      return cues
        .slice()
        .sort((a, b) => policy.layers[layer(b)].priority - policy.layers[layer(a)].priority)
        .slice(0, limit)
    },
  }
}
