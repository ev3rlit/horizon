// Design oracle only. No clocks, workers, engine imports or implicit process state.
// The harness supplies validated group counts, byte ceilings and one history per workload.
const integer = (x, low, high = Number.MAX_SAFE_INTEGER) => {
  if (!Number.isSafeInteger(x) || x < low || x > high) throw new RangeError('integer')
  return x
}
const leaf = (op, data = {}) => Object.freeze({ op, ...data })
export const compose = (...items) => Object.freeze(items.flat())
export const reserve = (count) => leaf('reserve', { count })
export const scale = (factor) => leaf('scale', { factor })
export const limit = (count) => leaf('limit', { count })
export const serial = () => leaf('serial')
export const fixed = (count) => leaf('fixed', { count })
export const parallel = () => leaf('parallel')
export const available = () => leaf('available')
export const adaptive = () => leaf('adaptive')
export const algorithm = (id, version, params) => leaf('algorithm', { id, version, params })
export const roundRobin = () => leaf('roundRobin')
export const balance = () => leaf('balance')
export const throughput = () => leaf('throughput')
export const lowLatency = () => leaf('lowLatency')
export const defaults = compose(reserve(1), adaptive(), balance(), throughput())

// Slots in use and retiring are disjoint within one scope. The same lease can
// appear at three different levels, so remaining budgets intersect, never add.
export function resolve(host, scopes = []) {
  const logical = Number.isSafeInteger(host.logical) && host.logical > 0 ? host.logical : 0
  const groups = integer(host.groups, 0)
  const slots = integer(host.slots ?? 16, 0, 16)
  let cap = Math.min(16, slots, logical)
  let free = cap
  const rules = {}
  const origin = {}
  for (const { name, policy = [], used = 0, retiring = 0 } of [
    { name: 'engine', policy: defaults, used: host.used, retiring: host.retiring },
    ...scopes,
  ]) {
    const seen = new Set()
    for (const part of compose(policy)) {
      const { op } = part
      if (op === 'reserve') cap = Math.min(cap, Math.max(0, logical - integer(part.count, 0)))
      else if (op === 'limit') cap = Math.min(cap, integer(part.count, 0))
      else if (op === 'scale') {
        if (!Number.isFinite(part.factor) || part.factor < 0 || part.factor > 1)
          throw new RangeError('scale')
        cap = Math.floor(cap * part.factor)
      } else {
        let axis
        if (['serial', 'fixed', 'parallel', 'available', 'adaptive', 'algorithm'].includes(op))
          axis = 'width'
        else if (['roundRobin', 'balance'].includes(op)) axis = 'placement'
        else if (['throughput', 'lowLatency'].includes(op)) axis = 'goal'
        else throw new Error('unknown operation')
        if (seen.has(axis)) throw new Error('conflicting ' + axis)
        if (op === 'fixed') integer(part.count, 1, 16)
        if (op === 'algorithm') {
          if (typeof part.id !== 'string' || !part.id) throw new Error('algorithm id')
          integer(part.version, 1)
        }
        seen.add(axis)
        rules[axis] = part
        origin[axis] = name
      }
    }
    free = Math.min(free, Math.max(0, cap - integer(used, 0) - integer(retiring, 0)))
  }
  const maximum = Math.min(cap, groups, integer(host.fit ?? 16, 0, 16))
  const available = Math.min(maximum, free, integer(host.freeFit ?? 16, 0, 16))
  return { ...rules, origin, maximum, available, groups, units: integer(host.units ?? groups, 0) }
}

function candidates(maximum) {
  const widths = [maximum, 0]
  for (let w = 2; w < maximum; w *= 2) widths.push(w)
  return widths
}

export function decide(context, history = {}, registry = new Map()) {
  const { width: rule, maximum, available, groups, units } = context
  const choice = (width, reason) => ({ width, reason })
  switch (rule.op) {
    case 'serial':
      return choice(0, 'serial')
    case 'fixed':
      if (rule.count > available) throw new Error('infeasible')
      return choice(rule.count, 'fixed')
    case 'parallel':
      if (available < 2) throw new Error('infeasible')
      return choice(available, 'parallel')
    case 'available':
      return choice(available >= 2 ? available : 0, 'available')
    case 'algorithm': {
      const fn = registry.get(rule.id + '@' + rule.version)
      if (!fn) throw new Error('unregistered')
      const width = fn(Object.freeze({ available, groups, units }), structuredClone(rule.params))
      return choice(integer(width, 0, available), 'algorithm')
    }
    case 'adaptive':
      break
    default:
      throw new Error('unknown allocator')
  }
  if (available < 2) return choice(0, 'insufficient')
  if (available < maximum) return choice(available, 'contended')
  const widths = candidates(maximum)
  const missing = widths.find((w) => history.scores?.[w] === undefined)
  if (missing !== undefined) return choice(missing, 'sample')
  if (history.held < 8) return choice(history.winner, 'hold')
  const oldest = widths
    .filter((w) => w !== history.winner)
    .sort((a, b) => history.seen[a] - history.seen[b] || a - b)[0]
  return choice(oldest, 'probe')
}

// All intervals are disjoint and in microseconds. "save" only includes
// additional explicit checkpoints outside the timed rounds.
export function cost(goal, { open, rounds, save = 0, close }) {
  if (!rounds.length) return null
  const durations = [open, ...rounds, save, close]
  if (durations.some((x) => !Number.isFinite(x) || x < 0)) throw new RangeError('duration')
  let value
  if (goal.op === 'throughput') {
    value = durations.reduce((a, b) => a + b, 0) / rounds.length
  } else if (goal.op === 'lowLatency') {
    value = rounds.toSorted((a, b) => a - b)[Math.ceil(rounds.length * 0.95) - 1]
  } else throw new Error('unknown goal')
  const result = Math.round(value)
  return result === 0 ? null : integer(result, 1, 2 ** 48)
}

// One valid observation represents a natural, completed session. A caller
// never repeats a user operation to get an alternative measurement.
export function observe(history, decision, cost) {
  const { width, reason } = decision
  if (cost === null || !['sample', 'hold', 'probe'].includes(reason)) return history
  integer(cost, 1, 2 ** 48)
  const old = history.scores?.[width]
  const score = old === undefined ? cost : Math.floor((3 * old + cost + 2) / 4)
  const scores = { ...history.scores, [width]: score }
  const step = (history.step ?? 0) + 1
  const seen = { ...history.seen, [width]: step }
  const best = Object.keys(scores)
    .map(Number)
    .sort((a, b) => scores[a] - scores[b] || a - b)[0]
  let winner = history.winner
  let challenger
  if (reason === 'sample') winner = best
  else if (scores[best] < scores[winner]) {
    if (best === history.challenger) winner = best
    else challenger = best
  }
  const held = reason === 'hold' && winner === history.winner ? history.held + 1 : 0
  return { step, scores, seen, winner, challenger, held }
}

// Inputs are whole, independent groups in canonical order, with positive costs.
export function assign(weights, width, placement) {
  integer(width, 1, Math.min(16, weights.length))
  const work = weights.map((weight, i) => ({ weight: integer(weight, 1, 2 ** 32), i }))
  if (placement.op === 'roundRobin') return work.map(({ i }) => i % width)
  if (placement.op !== 'balance') throw new Error('unknown placement')
  const loads = Array(width).fill(0)
  const slots = []
  for (const { weight, i } of work.sort((a, b) => b.weight - a.weight || a.i - b.i)) {
    const slot = loads.indexOf(Math.min(...loads))
    slots[i] = slot
    loads[slot] += weight
  }
  return slots
}
