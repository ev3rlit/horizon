// A profile used by a sampled surface often depends on u and a fixed section
// index, not v. Keep only numeric tuples created by the same local closure on
// the current synchronous sheet. No captured frame or grid survives the call.
type Entry = { point: number[]; depth: number; steps: number }
type Profile = (...args: any[]) => any
export type SampleRun = {
  depth: number
  steps: number
  grid?: {
    remaining: number
    effects: number
    profiles: Map<Profile, Map<number, Map<number | undefined, Entry>>>
  }
}

// A freshly constructed list can be copied on hits without changing the
// observable identity of a value returned by reference from an outer scope.
export function createsPoint(value: unknown) {
  if (!Array.isArray(value) || value[0] !== 'fn') return false
  let body = value[2]
  while (Array.isArray(body) && body[0] === 'let') body = body[2]
  return Array.isArray(body) && body[0] === 'list' && body.length === 4
}

const coordinate = (n: unknown) => Number.isFinite(n) && !Object.is(n, -0)

export function sampleProfile(run: SampleRun, profile: Profile, maxSteps: number): Profile {
  return (...args) => {
    const grid = run.grid
    if (!grid || (args.length !== 1 && args.length !== 2) || !args.every(coordinate))
      return profile(...args)
    const [u, section] = args
    const column = grid.profiles.get(profile)
    const row = column?.get(u)
    const prior = row?.get(section)
    if (prior && prior.depth === run.depth && run.steps + prior.steps <= maxSteps) {
      run.steps += prior.steps
      return prior.point.slice()
    }
    const { effects } = grid
    const before = run.steps
    const point = profile(...args)
    // Never fold an emission, row charge, nested output or a non-numeric
    // value. The ordinary evaluator handles misses and all limit failures.
    if (
      grid.remaining > 0 &&
      !prior &&
      effects === grid.effects &&
      Array.isArray(point) &&
      point.length === 3 &&
      point.every(Number.isFinite)
    ) {
      const entries = column ?? new Map<number, Map<number | undefined, Entry>>()
      const samples = row ?? new Map<number | undefined, Entry>()
      if (!column) grid.profiles.set(profile, entries)
      if (!row) entries.set(u, samples)
      samples.set(section, { point: point.slice(), depth: run.depth, steps: run.steps - before })
      grid.remaining--
    }
    return point
  }
}
