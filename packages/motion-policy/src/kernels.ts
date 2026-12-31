export type Observation = {
  world: string
  generation: number
  entity: string
  tick: number
  values: readonly number[]
}
export type Policy = {
  revision: string
  inputs: number
  hidden: number
  limits: readonly (readonly [number, number])[]
  deadline: number
}
export type Memory = Pick<Observation, 'world' | 'generation' | 'entity' | 'tick'> & {
  revision: string
  hidden: readonly number[]
}
export type Provider = (
  x: readonly number[],
  h: readonly number[],
) => { action: readonly number[]; hidden: readonly number[] }
function check(v: readonly number[], n: number) {
  if (v.length !== n || !Array.from(v).every(Number.isFinite)) throw RangeError('policy.dimension')
  return Object.freeze([...v])
}
/** Validate the model revision, tensor dimensions, limits and response deadline. */
export function define(p: Policy): Policy {
  if (
    !p.revision ||
    !p.limits.length ||
    !Number.isFinite(p.deadline) ||
    p.deadline < 0 ||
    ![p.inputs, p.hidden].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    !p.inputs ||
    p.limits.some(([a, b]) => !(a <= b && Number.isFinite(a) && Number.isFinite(b)))
  )
    throw RangeError('policy.schema')
  return structuredClone(p)
}
/** Restrict an observation to a unique ordered subset of visible components. */
export function observe(o: Observation, mask: readonly number[]) {
  if (
    !o.world ||
    !o.entity ||
    ![o.generation, o.tick, ...mask].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    new Set(mask).size !== mask.length
  )
    throw RangeError('policy.scope')
  return {
    ...o,
    values: check(
      mask.map((i) => o.values[i]),
      mask.length,
    ),
  }
}
/** Clamp actions to the approved ranges and retain the rejected component. */
export function project(action: readonly number[], limits: Policy['limits']) {
  check(action, limits.length)
  const controls = action.map((x, i) => Math.max(limits[i][0], Math.min(limits[i][1], x)))
  return { controls, loss: action.map((x, i) => x - controls[i]) }
}
/** Validate the model and extract scoped observation and hidden state vectors. */
export function prepare(p: Policy, o: Observation, previous?: Memory) {
  define(p)
  const { world, entity, generation, tick } = observe(
    o,
    o.values.map((_, i) => i),
  )
  if (
    previous &&
    (previous.world !== world ||
      previous.entity !== entity ||
      previous.generation !== generation ||
      previous.revision !== p.revision ||
      previous.tick >= tick)
  )
    throw RangeError('policy.stale')
  return {
    world,
    entity,
    generation,
    tick,
    x: check(o.values, p.inputs),
    h: check(previous?.hidden ?? Array(p.hidden).fill(0), p.hidden),
  }
}
/** Validate dimensions and isolate recurrent memory by world, entity and generation. */
export function infer(p: Policy, provider: Provider, o: Observation, previous?: Memory) {
  const { world, entity, generation, tick, x, h } = prepare(p, o, previous)
  const r = provider(x, h)
  const next: Memory = {
    world,
    entity,
    generation,
    tick,
    revision: p.revision,
    hidden: check(r.hidden, p.hidden),
  }
  return { ...project(r.action, p.limits), next }
}
/** Match a provider completion against its originating observation and deadline. */
export function accept(p: Policy, o: Observation, r: ReturnType<typeof infer>, elapsed: number) {
  const n = r.next
  if (
    !(elapsed >= 0 && elapsed <= p.deadline) ||
    p.revision !== n.revision ||
    o.generation !== n.generation ||
    o.world !== n.world ||
    o.entity !== n.entity ||
    o.tick !== n.tick
  )
    throw RangeError('policy.stale')
  check(n.hidden, p.hidden)
  check(r.loss, p.limits.length)
  if (project(r.controls, p.limits).loss.some((x) => x !== 0)) throw RangeError('policy.bounds')
  return structuredClone(r)
}
/** Construct a fixed recurrent ReLU network with a linear action head. */
export function recurrent(
  input: readonly (readonly number[])[],
  feedback: readonly (readonly number[])[],
  output: readonly (readonly number[])[],
): Provider {
  const [a, b, c] = structuredClone([input, feedback, output])
  function dot(row: readonly number[], v: readonly number[]) {
    return check(row, v.length).reduce((s, x, i) => s + x * v[i], 0)
  }
  if (!a.length || b.length !== a.length || !c.length) throw RangeError('policy.model')
  return (x, h) => {
    const hidden = a.map((row, i) => Math.max(0, dot(row, x) + dot(b[i], h)))
    return { action: c.map((row) => dot(row, hidden)), hidden }
  }
}
