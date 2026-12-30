// 02 design witness. No engine, worker, OS counters, recorder or product inputs.
// Durations in the model are integer nanoseconds. A quotient is never rounded
// before comparing it with a boundary. [1, 0] denotes a positive infinite bound.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

export const plan = JSON.parse(readFileSync(new URL('./plan.json', import.meta.url)))
const { statistics: s, environment: env } = plan
const q = (xs, percentile) => xs.toSorted((a, b) => a - b)[Math.ceil((xs.length * percentile) / 100) - 1]
const sum = (xs) => xs.reduce((v, x) => v + x, 0)
const cmp = ([a, b], [c, d]) => Number(BigInt(a) * BigInt(d) - BigInt(c) * BigInt(b))
const unknown = () => ({ lo: [0, 1], hi: [1, 0] })
const inverse = ([n, d]) => [d, n]

export function clockGuard({ consecutive, empty }) {
  for (const xs of [consecutive, empty]) {
    if (
      !Array.isArray(xs) ||
      xs.length !== env.clockSamples ||
      !xs.every((t) => Number.isSafeInteger(t) && t >= 0)
    )
      return null
  }
  const positive = consecutive.filter((t) => t > 0)
  if (positive.length < env.minPositiveSamples) return null
  const guard = Math.max(1, q(positive, 95), q(empty, 95))
  return guard <= env.maxClockNs ? guard : null
}

function pressureWindow({ ms, cores, allMs, busyMs, ownUs }) {
  if (
    ![ms, cores, allMs, busyMs, ownUs].every(Number.isFinite) ||
    !Number.isInteger(cores) ||
    cores < 1 ||
    ms <= 0 ||
    allMs <= 0 ||
    busyMs < 0 ||
    busyMs > allMs ||
    ownUs < 0 ||
    Math.abs(allMs - ms * cores) > env.capacityTolerance * ms * cores ||
    ownUs > busyMs * 1000 + env.capacityTolerance * allMs * 1000
  )
    return 'unknown'
  return Math.max(0, busyMs * 1000 - ownUs) > env.maxOther * 1000 * allMs ? 'busy' : 'clear'
}

// Both counter deltas start at the same instant. Idle time after the arm
// must not dilute a burst. For an unobservable process contribution use 0.
export function pressure(raw, padded = raw) {
  if (
    !raw ||
    !padded ||
    padded.ms < env.minArmWindowMs ||
    padded.ms < raw.ms ||
    padded.cores !== raw.cores ||
    padded.busyMs < raw.busyMs ||
    padded.allMs - padded.busyMs < raw.allMs - raw.busyMs ||
    padded.ownUs < raw.ownUs
  )
    return 'unknown'
  const windows = [pressureWindow(raw), pressureWindow(padded)]
  return windows.includes('unknown') ? 'unknown' : windows.includes('busy') ? 'busy' : 'clear'
}

// Only call after the independent correctness, resource, calibration and
// identity checks. A bad clock or incomplete pair stops its series upstream.
export function envelope(metric, A, B, health, guardNs) {
  assert(['p95', 'speed'].includes(metric))
  assert(['clear', 'busy', 'unknown'].includes(health))
  assert(Array.isArray(A) && Array.isArray(B))
  assert(A.length === B.length && (A.length === 100 || (metric === 'p95' && A.length === 500)))
  for (const xs of [A, B]) {
    assert(xs.every((x) => Number.isSafeInteger(x) && x >= 0))
    assert(q(xs, 50) > 0 && q(xs, 95) > env.maxClockNs)
  }
  const speed = metric === 'speed'
  const [x, y] = speed ? [sum(A), sum(B)] : [q(B, 95), q(A, 95)]
  assert(Number.isSafeInteger(guardNs) && guardNs >= 1 && guardNs <= s.maxDurationGuardNs)
  const guard = guardNs * (speed ? A.length : 1)
  assert([x + guard, y + guard].every(Number.isSafeInteger) && x > guard && y > guard)
  const raw = [x, y]
  return health === 'clear'
    ? { raw, lo: [x - guard, y + guard], hi: [x + guard, y - guard] }
    : { raw, ...unknown() }
}
function classify(metric, { lo, hi }) {
  assert(cmp(lo, hi) <= 0)
  if (metric === 'control') {
    return cmp(lo, inverse(s.latencyLimit)) >= 0 && cmp(hi, s.latencyLimit) <= 0 ? 'pass' : 'outside'
  }
  assert(metric === 'p95' || metric === 'speed')
  if (metric === 'speed')
    return cmp(lo, s.speedLimit) >= 0 ? 'pass' : cmp(hi, s.speedLimit) < 0 ? 'miss' : 'uncertain'
  return cmp(hi, s.latencyLimit) <= 0 ? 'pass' : cmp(lo, s.latencyLimit) > 0 ? 'miss' : 'uncertain'
}
function ordered(rows, n) {
  assert(rows.length <= 2 * n && rows.length % 2 === 0)
  for (let i = 0; i < rows.length; i += 2) {
    const block = rows.slice(i, i + 2)
    assert(block.every((r) => r.block === i / 2 + 1))
    assert.deepEqual(block.map((r) => r.order).sort(), s.orders)
  }
  return s.orders.map((order) => rows.filter((r) => r.order === order))
}
export function control(rows) {
  const n = s.controlsPerOrder
  const counts = ordered(rows, n).map((g) => g.filter((r) => classify('control', r) === 'pass').length)
  if (counts.some((x) => x + n - rows.length / 2 < s.controlsNeeded)) return 'unstable'
  return rows.length === n * 2 ? 'stable' : 'continue'
}

// No early pass or miss. Stop only if *no* completion of both orders could
// yield either decision. A block contains one AB and one BA.
export function decision(metric, rows) {
  assert(metric === 'p95' || metric === 'speed')
  const n = s.comparisonPerOrder,
    k = s.allowedOutside
  const groups = ordered(rows, n)
  const feasible = (label) =>
    groups.every((g) => g.filter((r) => classify(metric, r) === label).length + n - g.length >= n - k)
  if (rows.length < 2 * n) {
    return { status: feasible('pass') || feasible('miss') ? 'continue' : 'inconclusive' }
  }
  const bands = groups.map((g) => ({
    lo: g.map((r) => r.lo).sort(cmp)[k],
    hi: g.map((r) => r.hi).sort(cmp)[n - 1 - k],
  }))
  const verdicts = bands.map((b) => classify(metric, b))
  const status =
    verdicts[0] === verdicts[1] && verdicts[0] !== 'uncertain' ? verdicts[0] : 'inconclusive'
  assert.equal(status === 'pass', feasible('pass'))
  assert.equal(status === 'miss', feasible('miss'))
  return { status, bands, verdicts }
}

function atMost(n, k, failure) {
  let term = (1 - failure) ** n,
    result = term
  for (let i = 1; i <= k; i++) {
    term *= ((n - i + 1) * failure) / (i * (1 - failure))
    result += term
  }
  return result
}
export function design(n) {
  const series = plan.conditions.length * s.orders.length
  let k = -1
  while (k + 1 < n / 2 && 2 * series * atMost(n, k + 1, 0.5) <= s.familyAlpha) k++
  if (k < 0) return { n }
  const power = (p) => atMost(n, k, 1 - p)
  return {
    n,
    k,
    needed: n - k,
    coverage: 1 - 2 * series * atMost(n, k, 0.5),
    at80: power(0.8),
    at90: power(s.designProbability),
    at95: power(0.95),
    both: Math.max(0, 2 * power(s.designProbability) - 1),
  }
}

export function budget(c, prior) {
  const controls = c.controls.length * s.controlsPerOrder * 2,
    product = s.comparisonPerOrder * 2
  const trace = plan.limits[c.host].tracePairs
  const added = controls + product + trace
  return { prior, controls, product, trace, added, cap: prior + added }
}

// Limits concern pairs that STARTED. A stopped or pending pair is never free.
// Each condition has its own non-transferable buckets. Reconstruct on resume.
export function remaining(c, prior, started) {
  const quota = budget(c, prior)
  const left = {
    ...Object.fromEntries(c.controls.map((side) => [side + side, 2 * s.controlsPerOrder])),
    AB: quota.product,
    trace: quota.trace,
  }
  const seen = new Set()
  let stopped = false
  for (const { id, role, state } of started) {
    assert(!stopped && typeof id === 'string' && id.length && !seen.has(id))
    seen.add(id)
    assert(['complete', 'pending', 'stopped'].includes(state))
    assert(Object.hasOwn(left, role) && left[role] > 0)
    left[role]--
    stopped = state !== 'complete'
  }
  return { left, used: prior + seen.size, stopped }
}

// Admissibility only. Time, quota, identity and integrity checks still precede
// each start. Historical receipts are not a source of v2 controls.
export function gates(c, clock, states) {
  assert(plan.conditions.includes(c))
  const ready = (id) => states[id] === 'stable'
  if (!Number.isSafeInteger(clock) || clock < 1 || clock > env.maxClockNs) return 'clock'
  for (const id of c.requires ?? []) {
    const prerequisite = plan.conditions.find((x) => x.id === id && x.host === c.host)
    assert(prerequisite)
    if (!prerequisite.controls.every((side) => ready(id + '/' + side + side))) return 'prerequisite'
  }
  for (const side of c.controls) {
    const key = c.id + '/' + side + side
    if (states[key] === 'unstable') return 'withheld'
    if (!ready(key)) return 'control-' + side + side
  }
  return 'comparison'
}
