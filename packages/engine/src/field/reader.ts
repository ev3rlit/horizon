import { freeze, checkTree } from '../declarations.js'
import { readerInput } from '../observation/revisions.js'
import {
  valid,
  match,
  supplySchema,
  type Observation,
  type Requirement,
  type Supply,
} from '../observation/index.js'
import { combine, span, outputBounds, type Range } from './bounds.js'
import { EngineFault, attempt, issue, type Result } from '../result.js'
import { port, type Ports, type Getter } from '../composition/record-plan.js'
import type { Processor } from '../composition/processor.js'
import { execute } from '../operation/plan.js'
import { prepare, fieldSchema } from './scalar.js'
import { field, type VolumeField } from './volume.js'
import {
  convert,
  type Bound,
  type Meaning,
  type PureRule,
  type SampleValue,
  type Triple,
} from './meaning.js'
import type { LinkedOutput } from './program.js'
import type { Unit } from '../units/catalog.js'

export type Provider = Readonly<{
  owner: string
  unit?: Unit
  supply?: Supply
  contribution?: Readonly<{ key: string; weight: number }>
  /** A trusted adapter samples only the pinned copy. */
  sample?: (data: unknown, coordinates: readonly number[], tick: number) => SampleValue
  valid?: () => boolean
}>
export type FieldBinding = Readonly<{
  observation: Observation
  providers: Readonly<Record<string, Provider>>
  requirement?: Requirement
  purpose?: 'display' | 'decision'
  parents?: readonly Observation[]
}>
export type Evidence = Readonly<{
  meaning?: Meaning
  sources: readonly string[]
  contributions: readonly string[]
  lost: readonly string[]
  proof: 'bound' | 'estimate' | 'unknown'
  interval?: readonly [number, number]
}>
export type Reading<T> = Readonly<{
  values: T
  evidence: Readonly<Record<string, Evidence>>
  at: number
  revision: number
}>
export type Reader<T> = Readonly<{
  read(inputs?: Readonly<Record<string, SampleValue>>): Result<Reading<T>>
  release(): void
}>

function fail(code: string, id?: string): never {
  throw new EngineFault(
    issue('field.' + code, { kind: 'rejection', phase: 'runtime', path: id ? ['providers', id] : [] }),
  )
}
type Lookup = (id: string, point: readonly number[]) => SampleValue
const samples: Processor<Lookup> = { id: 'fieldRead', version: 1, link: () => fail('authority') }
export const fieldPorts: Ports = {
  vfAtXZ: port<[string, number, number]>(
    'query',
    {},
    3,
    (get) => (id, x, z) => get(samples)(id, [x, z]),
  ),
  vfAtXYZ: port<[string, number, number, number]>(
    'query',
    {},
    4,
    (get) => (id, x, y, z) => get(samples)(id, [x, y, z]),
  ),
}

function adapt(b: Bound, data: unknown, provider: Provider, tick: number) {
  const {
    domain: d,
    value: v,
    declaration: { id },
  } = b
  if (provider.unit && provider.unit !== v.unit) return fail('unit', id)
  if (provider.sample) return (q: readonly number[]) => provider.sample!(data, q, tick)
  if (typeof data === 'number' || Array.isArray(data)) return () => data as SampleValue
  if (!data || typeof data !== 'object') return fail('missing', id)
  if (d.axes === 'xz') {
    const f = fieldSchema.parse(data)
    if (f.unit !== v.unit || f.lattice.space.unit !== d.unit) return fail('unit', id)
    if (f.lattice.space.id !== d.space || f.edge !== d.boundary) return fail('axes', id)
    const grid = prepare(f, [])
    return (q: readonly number[]) => grid.read(q[0], q[1], ['providers', id], 'runtime')
  }
  const grid = field.scalar(data as VolumeField)
  if (grid.clock !== undefined && grid.clock !== d.clock) return fail('stale', id)
  if (grid.space !== d.space) return fail('axes', id)
  if (grid.unit !== v.unit && !(v.quantity === 'extinction' && grid.unit === 'm^-1'))
    return fail('unit', id)
  if (
    (grid.sampledAt !== undefined && tick < grid.sampledAt) ||
    (grid.expiresAt !== undefined && tick > grid.expiresAt)
  )
    return fail('stale', id)
  return (q: readonly number[]) => {
    const p =
      d.boundary === 'reject'
        ? q
        : q.map((x, i) => {
            const min = grid.origin[i],
              span = grid.step[i] * (grid.size[i] - 1)
            return d.boundary === 'clamp'
              ? Math.max(min, Math.min(min + span, x))
              : min + ((((x - min) % span) + span) % span)
          })
    return field.sample(grid, p as Triple, tick)
  }
}
function verifyValue(value: SampleValue, b: Bound) {
  const number = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
  if (
    b.value.shape === 'scalar'
      ? !number(value)
      : !Array.isArray(value) || value.length !== 3 || !value.every(number)
  )
    fail('schema', b.declaration.id)
  if (typeof value === 'number') {
    if (
      ['mass', 'volume', 'density', 'massDensity', 'extinction', 'transmittance'].includes(
        b.value.quantity,
      ) &&
      value < 0
    )
      fail('unit', b.declaration.id)
    if (b.value.quantity === 'transmittance' && value > 1) fail('unit', b.declaration.id)
  }
  return value
}
function scale(x: SampleValue, k: number): SampleValue {
  return typeof x === 'number' ? x * k : [x[0] * k, x[1] * k, x[2] * k]
}
function contribution(id: string, providers: Map<string, Provider>) {
  const c = providers.get(id)?.contribution ?? { key: id, weight: 1 }
  if (!c.key || !Number.isFinite(c.weight) || c.weight < 0 || c.weight > 1) fail('overlap', id)
  return c
}

export function openReader(
  binding: FieldBinding,
  bound: Map<string, Bound>,
  rules: Map<string, PureRule>,
  links: Map<string, LinkedOutput>,
): Result<Reader<Record<string, unknown>>> {
  return attempt(
    () => {
      const pin = binding.observation,
        parents = [...(binding.parents ?? [])]
      const requirement = binding.requirement && structuredClone(binding.requirement)
      const decision = binding.purpose !== 'display'
      const providers = new Map(
        Object.entries(binding.providers).map(([k, p]) => [
          k,
          {
            ...p,
            supply: p.supply && structuredClone(p.supply),
            contribution: p.contribution && { ...p.contribution },
          },
        ]),
      )
      let closed = false
      function guard() {
        if (
          closed ||
          !valid(pin) ||
          parents.some((p) => !valid(p) || p.scope !== pin.scope || p.generation !== pin.generation)
        )
          fail('authority')
        if (parents.some((p) => p.producerClock !== pin.producerClock || p.at !== pin.at)) fail('stale')
        if (
          parents.some(
            (p) =>
              p.frameOfReference !== pin.frameOfReference || p.originRevision !== pin.originRevision,
          )
        )
          fail('axes')
        if (
          [pin, ...parents].some((p) => p.quality === 'hold') &&
          (decision || !requirement?.maxLagTicks)
        )
          fail('stale')
      }
      guard()
      const adapters = new Map<string, (q: readonly number[]) => SampleValue>()
      function access(id: string, b: Bound) {
        const p = providers.get(id)
        if (
          !p ||
          !('owner' in b.declaration) ||
          p.owner !== b.declaration.owner ||
          !pin.permittedFields.includes(id) ||
          p.valid?.() === false
        )
          return fail('authority', id)
        if (pin.producerClock !== b.domain.clock || pin.frameOfReference !== b.domain.space)
          return fail('stale', id)
        if (p.supply && !supplySchema.safeParse(p.supply).success) fail('schema', id)
        if (requirement) {
          const supply = p.supply ?? { provides: [b.value.quantity] }
          const result = match(
            decision ? { ...requirement, estimated: false } : requirement,
            supply,
            pin.quality === 'hold' ? 1 : 0,
          )
          if (!result.ok) fail(result.reasons.some((r) => r.kind === 'lost') ? 'loss' : 'missing', id)
        }
        if (!adapters.has(id)) adapters.set(id, adapt(b, readerInput(pin, id, p.sample), p, pin.at))
        return adapters.get(id)!
      }
      function read(
        inputs: Readonly<Record<string, SampleValue>> = {},
      ): Result<Reading<Record<string, unknown>>> {
        return attempt(
          () => {
            guard()
            checkTree(inputs)
            const cache = new Map<string, SampleValue>()
            const used = new Set<string>(),
              touched = new Set<string>()
            const ranges = new Map<string, Range | undefined>(),
              observed = new Map<string, Range | undefined>()
            let work = 0
            const get: Lookup = (id, q) => {
              if (++work > 1_000_000) fail('capacity', id)
              const b = bound.get(id)
              if (!b || q.length !== b.domain.axes.length || !q.every(Number.isFinite))
                return fail('axes', id)
              const d = b.declaration
              const key = JSON.stringify([id, ...q])
              const hit = cache.get(key)
              if (hit !== undefined) return hit
              function run(): SampleValue {
                if ('owner' in d) return access(id, b!)(q)
                const [a, c] = d.inputs,
                  p = d.parameters
                // Only add@1 applies representation weights. Other rules must
                // receive an already reconciled contribution on a single input.
                if (d.rule !== 'add@1') checkDistinct(d.inputs, id)
                const unit = (from: Unit, to: Unit) => convert(from, to, ['fields', id])
                switch (d.rule) {
                  case 'slice@1':
                    return get(a, [q[0], unit(p.unit as Unit, b!.domain.unit)(p.y as number), q[1]])
                  case 'density@1': {
                    const volume = get(c, q) as number
                    if (volume <= 0) fail('unit', id)
                    return unit(bound.get(a)!.value.unit, 'kg')(get(a, q) as number) / volume
                  }
                  case 'extinction@1':
                    return (get(a, q) as number) * (p.coefficient as number)
                  case 'transmittance@1': {
                    const delta = (p.displacement as number[]).map(unit(p.unit as Unit, b!.domain.unit))
                    const length = unit(b!.domain.unit, 'm')(Math.hypot(...delta))
                    const steps = p.steps as number
                    let sum = 0
                    for (let i = 0; i < steps; i++)
                      sum += get(
                        a,
                        delta.map((dx, j) => q[j] + dx * ((i + 0.5) / steps)),
                      ) as number
                    if (!Number.isFinite(sum * length)) fail('unit', id)
                    return Math.exp((-sum * length) / steps)
                  }
                  case 'add@1': {
                    const sum = new Map<string, number>()
                    for (const source of b!.sources) {
                      const part = contribution(source, providers)
                      sum.set(part.key, (sum.get(part.key) ?? 0) + part.weight)
                    }
                    for (const weight of sum.values())
                      if (Math.abs(weight - 1) > 1e-12) fail('overlap', id)
                    const take = (name: string) => {
                      const parent = bound.get(name)!
                      const w =
                        parent.sources.length === 1
                          ? contribution(parent.sources[0], providers).weight
                          : 1
                      return scale(get(name, q), w * unit(parent.value.unit, b!.value.unit)(1))
                    }
                    const x = take(a),
                      y = take(c)
                    if (typeof x === 'number' && typeof y === 'number') return x + y
                    if (typeof x === 'number' || typeof y === 'number') return fail('schema', id)
                    return [x[0] + y[0], x[1] + y[1], x[2] + y[2]]
                  }
                  default:
                    return rules.get(d.rule)!.evaluate(
                      d.inputs.map((k) => get(k, q)),
                      p,
                    )
                }
              }
              const value = verifyValue(run(), b)
              if (typeof value === 'number') {
                let range: Range | undefined
                if ('owner' in d) {
                  const abs = providers.get(id)?.supply?.bounds?.['field.abs']
                  if (abs) range = span(value, abs.value, abs.proof)
                } else {
                  const [a, c] = d.inputs
                  const read = (key: string) => ranges.get(JSON.stringify([key, ...q]))
                  const scaled = (k: string, to: Unit, weight = 1) =>
                    combine('mul', read(k), span(weight * convert(bound.get(k)!.value.unit, to, [])(1)))
                  if (d.rule === 'add@1') {
                    const part = (k: string) => {
                      const keys = bound.get(k)!.sources
                      return scaled(
                        k,
                        b.value.unit,
                        keys.length === 1 ? contribution(keys[0], providers).weight : 1,
                      )
                    }
                    range = combine('add', part(a), part(c))
                  } else if (d.rule === 'density@1') range = combine('div', scaled(a, 'kg'), read(c))
                  else if (d.rule === 'extinction@1')
                    range = combine('mul', read(a), span(d.parameters.coefficient as number))
                  else if (d.rule === 'slice@1') {
                    const y = convert(
                      d.parameters.unit as Unit,
                      b.domain.unit,
                      [],
                    )(d.parameters.y as number)
                    range = ranges.get(JSON.stringify([a, q[0], y, q[1]]))
                  }
                }
                if (range) ranges.set(key, range)
              }
              const copy = typeof value === 'number' ? value : (Object.freeze([...value]) as Triple)
              cache.set(key, copy)
              return copy
            }
            function checkDistinct(ids: Iterable<string>, name: string) {
              const owners = new Map<string, string>()
              for (const id of ids) {
                for (const s of bound.get(id)!.sources) {
                  const key = contribution(s, providers).key
                  const previous = owners.get(key)
                  if (previous !== undefined && previous !== id) fail('overlap', name)
                  owners.set(key, id)
                }
              }
            }
            const lookup: Lookup = (id, q) => {
              const b = bound.get(id)
              if (!b) return fail('missing', id)
              for (const s of b.sources) {
                used.add(s)
                touched.add(s)
              }
              const value = get(id, q)
              const r = ranges.get(JSON.stringify([id, ...q])),
                prior = observed.get(id)
              if (!observed.has(id)) observed.set(id, r)
              else if (!prior || !r || prior !== r) observed.set(id, undefined)
              return value
            }
            const processor: Getter = <T>(k: Processor<T>) =>
              k === samples ? (lookup as T) : fail('authority')
            const values: Record<string, unknown> = Object.create(null),
              evidence: Record<string, Evidence> = Object.create(null)
            for (const [name, link] of links) {
              used.clear()
              observed.clear()
              const output = execute(link.plan, { inputs, tick: pin.at, processor })
              if (!output.ok) throw new EngineFault(output.error)
              checkDistinct(observed.keys(), name)
              checkTree(output.value)
              values[name] = output.value
              const lost = new Set<string>(),
                parts = new Set<string>()
              for (const id of used) {
                const p = providers.get(id)!
                if (p.valid?.() === false) fail('authority', id)
                for (const key of p.supply?.lost ?? []) lost.add(key)
                parts.add(contribution(id, providers).key)
              }
              const extent = outputBounds(link.plan.document.value, observed)
              const max = requirement?.max?.['field.abs']
              if (max !== undefined) {
                const x = output.value,
                  r = extent.interval
                if (!r || typeof x !== 'number' || Math.max(x - r[0], r[1] - x) > max)
                  fail('undecided', name)
              }
              if (parts.size !== used.size) {
                const weights = new Map<string, number>()
                for (const source of used) {
                  const { key, weight } = contribution(source, providers)
                  weights.set(key, (weights.get(key) ?? 0) + weight)
                }
                if ([...weights.values()].some((w) => Math.abs(w - 1) > 1e-12)) fail('overlap', name)
              }
              evidence[name] = {
                ...(link.meaning ? { meaning: link.meaning } : {}),
                sources: [...used].sort(),
                contributions: [...parts].sort(),
                lost: [...lost].sort(),
                ...extent,
              }
            }
            for (const id of touched) if (providers.get(id)?.valid?.() === false) fail('authority', id)
            guard()
            return freeze({ values, evidence, revision: pin.revision, at: pin.at })
          },
          'runtime',
          'field.schema',
        )
      }
      return Object.freeze({
        read,
        release() {
          closed = true
          adapters.clear()
          providers.clear()
        },
      })
    },
    'runtime',
    'field.schema',
  )
}
