// Run from this checkout using node --import tsx tests/virtualized-field/final-numeric.mjs [report.json].
// No test fixtures, replay results, generated "expected" files or engine internals are imported.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import * as field from 'everlight-engine/field'
import * as observation from 'everlight-engine/observation'
import * as operation from 'everlight-engine/operation'
import * as execution from 'everlight-engine/execution'
import * as worlds from 'everlight-engine/worlds'
import * as vfx from 'everlight-engine/vfx'

const input = 'docs/features/virtualized-field/acceptance.cases.json'
const raw = JSON.parse(readFileSync(input, 'utf8'))
assert.equal(raw.version, 1)
const fingerprint = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const report = {
  node: process.version,
  fixture: fingerprint(input),
  verifier: fingerprint(new URL(import.meta.url)),
}
const take = (result) => {
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.value
}
const reject = (r, code) => {
  assert.equal(r.ok, false)
  assert.equal(r.error.code, code)
}
const near = (actual, expected, label = 'number') => {
  assert.ok(
    Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected)),
    label + ' ' + actual + ' vs ' + expected,
  )
}
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const vector = (a, b, label) => {
  assert.equal(a.length, b.length)
  a.forEach((v, i) => near(v, b[i], label + '[' + i + ']'))
}
const zero = [0, 0, 0]
const scope = { id: 'numericCheck', generation: 1 }
const owner = 'matter'
const domain = { space: 'Lab', axes: 'xyz', clock: 'sim', unit: 'm', boundary: 'reject' }
function readAt(values, revision = 0) {
  const grant = observation.authorize({
    scope: scope.id,
    generation: 1,
    id: 'instrument',
    fields: Object.keys(values),
    span: [0, 100],
  })
  return take(
    observation.pin(
      {
        source: 'live',
        scope: scope.id,
        generation: 1,
        at: revision,
        revision,
        committedThrough: revision,
        values,
        frameOfReference: domain.space,
        producerClock: domain.clock,
      },
      grant,
    ),
  )
}
function evaluate(plan, values, revision = 0) {
  const read = readAt(values, revision)
  const providers = Object.fromEntries(
    Object.keys(values).map((k) => [k, { owner: k === 'sun' ? 'cloud' : owner }]),
  )
  const session = take(plan.open({ observation: read, providers }))
  try {
    return take(session.read()).values
  } finally {
    session.release()
    read.release()
  }
}
function optics(coefficientM2PerKg) {
  return take(
    field.compile(
      field.dustOptics({
        domain,
        owner,
        source: 'airB',
        component: 'sand',
        coefficientM2PerKg,
        startM: zero,
        displacementM: [1, 0, 0],
      }),
    ),
  )
}

// A0.1 and A0.2. Generate the source from the eight corners, independently
// evaluate the affine function at interior points, and test scaled SI units.
{
  const a = raw.linear
  const exact = (x, y, z) =>
    x * a.coefficientsKPerM[0] + y * a.coefficientsKPerM[1] + z * a.coefficientsKPerM[2]
  const corners = Array.from({ length: 8 }, (_, i) => exact(i & 1, (i >> 1) & 1, i >> 2))
  const source = field.field.scalar({
    space: domain.space,
    origin: zero,
    size: [2, 2, 2],
    step: [1, 1, 1],
    unit: 'K',
    values: corners,
  })
  const [x, z0] = a.xzM
  const samples = a.yM.map((y) => field.field.sample(source, [x, y, z0]))
  const expected = a.yM.map((y) => exact(x, y, z0))
  vector(samples, expected, 'XYZ')
  vector(a.expectedK, expected, 'fixture XYZ')
  const gradient = field.field.gradient(source, [x, 0.5, z0])
  vector(gradient, a.coefficientsKPerM, 'gradient')
  const temp = field.define('temp', {
    domain,
    owner,
    value: { shape: 'scalar', quantity: 'temperature', unit: 'K', support: 'point' },
  })
  const slice = field.derive('slice', 'slice@1', [temp], { unit: 'cm', y: 50 })
  const plan = take(
    field.compile({ fields: [temp, slice], outputs: { v: field.at(slice, { x, z: z0 }) } }),
  )
  near(evaluate(plan, { temp: source }).v, exact(x, 0.5, z0))
  reject(field.compile({ fields: [temp], outputs: { v: field.at(temp, { x, z: z0 }) } }), 'field.axes')
  const xzGrid = field.scalarField(
    field.lattice(field.space(domain.space, 'm'), field.axis(0, 1, 2), field.axis(0, 1, 2)),
    'K',
    [0, 1, 2, 3].map((i) => exact(i & 1, 0.5, i >> 1)),
  )
  const plane = field.compileField(xzGrid)
  const get = (i, j) => take(plane.read(field.point(xzGrid.lattice.space, i, j))).value
  const xzGradient = [get(1, z0) - get(0, z0), get(x, 1) - get(x, 0)]
  vector(xzGradient, [a.coefficientsKPerM[0], a.coefficientsKPerM[2]], 'XZ')
  vector(a.expectedXZGradientKPerM, xzGradient, 'fixture XZ')
  const masses = ['kg', 'g'].map((unit, i) =>
    field.define('m' + i, {
      owner,
      domain,
      value: { quantity: 'mass', unit, shape: 'scalar', support: 'cellTotal' },
    }),
  )
  const combined = field.derive('all', 'add@1', masses)
  const doc = {
    fields: [...masses, combined],
    outputs: { mass: field.at(combined, { x, y: 0, z: z0 }) },
  }
  const kg = evaluate(take(field.compile(doc)), { m0: 1, m1: 1000 }).mass
  near(kg, 1 + 1000 / 1000)
  const extinction = -Math.log(evaluate(optics(3), { airB: 0.2, cellVolume: 2, sun: 1 }).eye)
  near(extinction, (3 * 0.2) / 2)
  reject(
    field.compile({
      ...doc,
      fields: [
        masses[0],
        { ...masses[1], value: { ...masses[1].value, support: 'cellMean' } },
        combined,
      ],
    }),
    'field.support',
  )
  report.linear = { samples, gradient, xzGradient, kg, extinction }
}

// A1.1, A1.2, A3.1. Clip each segment independently at the endpoint.
// Use the analytic antiderivative for the truth, never the engine's interval.
{
  const f = raw.fog,
    sigma = { startPerM: 0, slopePerM2: f.slopePerM2, lengthM: 1 }
  const exact = (x) => Math.exp((-f.slopePerM2 * x * x) / 2)
  vector(f.expectedT, f.endM.map(exact), 'fixture fog')
  const transmissions = f.endM.map((x) => field.linearFog(sigma, x).transmission)
  vector(transmissions, f.endM.map(exact), 'fog')
  const pin = readAt({ fog: sigma })
  const trials = []
  for (const n of f.cellCounts) {
    const h = 1 / n
    let wrong = 0,
      refined = 0,
      finalMismatch = 0,
      maxBias = 0
    for (let k = 1; k <= f.endpointCount; k++) {
      const x = k / f.endpointCount
      let tau = 0
      for (let i = 0; i < n; i++)
        tau += Math.max(0, Math.min(x, (i + 1) * h) - i * h) * f.slopePerM2 * (i + 0.5) * h
      const coarse = field.linearFog(sigma, x, n)
      near(coarse.opticalDepth, tau, 'tau')
      near(coarse.transmission, Math.exp(-tau), 'sampled T')
      const truth = exact(x)
      assert.ok(coarse.interval[0] <= truth && coarse.interval[1] >= truth)
      maxBias = Math.max(maxBias, Math.abs(tau - (f.slopePerM2 * x * x) / 2))
      const verdict = take(
        field.decide(pin, f.threshold, (_, accuracy) =>
          accuracy === 'current' ? coarse : field.linearFog(sigma, x),
        ),
      )
      wrong += Number(Math.exp(-tau) >= f.threshold !== truth >= f.threshold)
      refined += Number(verdict.refined)
      finalMismatch += Number(verdict.value !== truth >= f.threshold)
    }
    assert.ok(maxBias <= (f.slopePerM2 * h * h) / 8 + 1e-14)
    assert.equal(finalMismatch, 0)
    trials.push({ n, wrong, refined, finalMismatch, maxBias })
  }
  assert.deepEqual(
    trials.map((x) => x.wrong),
    f.rawMismatchCount,
  )
  assert.equal(f.allowedFinalMismatchCount, 0)
  for (const [interval, expected] of [
    [[0.7, 0.8], true],
    [[0.6, 0.69], false],
    [[0.6, 0.7], null],
    [f.unresolvedInterval, null],
  ]) {
    let count = 0
    const verdict = field.decide(pin, f.threshold, () => {
      count++
      return { proof: 'bound', interval }
    })
    assert.equal(count, expected === null ? 2 : 1)
    if (expected === null) reject(verdict, 'field.undecided')
    else assert.equal(take(verdict).value, expected)
  }
  pin.release()
  report.fog = { transmissions, trials }
}

// A2.1. Exact integer transport with one common denominator per step.
// Cell i starts with mass min(2i+1,4n-2i-1)/(2n²). The fraction crossing
// boundary j is min(j,2n-j)/(2n). Check every cell after every update.
{
  const t = raw.transport
  assert.equal(t.lengthM, 2)
  assert.equal(t.durationS, 1)
  const exactLeft = Math.exp(-t.durationS) / 2
  near(t.exactLeftKg, exactLeft)
  const source = field.field.scalar({
    space: 'Lab',
    origin: zero,
    size: [3, 2, 2],
    step: [1, 1, 1],
    unit: 'kg/m^3',
    values: Array.from({ length: 12 }, (_, i) => Number(i % 3 === 1)),
  })
  const wind = field.field.scalar({ ...source, unit: 'm/s', values: source.values.map((v) => v / 2) })
  const calm = field.field.constant(wind, 0)
  const passive = field.field.advect(field.field.vector(wind, calm, calm), source, t.durationS, 'reject')
  const passiveKg = field.field.integrate(passive.field).value
  near(passiveKg, 0.5)
  near(t.expectedPassiveKg, 0.5)
  const refinements = []
  let previous = Infinity,
    maxCellError = 0
  for (const n of t.cellsPerM) {
    const num = Array.from({ length: 2 * n }, (_, i) => BigInt(Math.min(2 * i + 1, 4 * n - 2 * i - 1)))
    let den = 2n * BigInt(n) ** 2n
    let massesKg = num.map((x) => Number(x) / Number(den))
    const faces = Array.from({ length: 2 * n - 1 }, (_, i) => ({
      id: 'edge' + i,
      from: i,
      to: i + 1,
      areaM2: 1,
      velocityMps: (1 - Math.abs(1 - (i + 1) / n)) / 2,
    })).reverse()
    const volumesM3 = massesKg.map(() => 1 / n)
    for (let step = 1; step <= n; step++) {
      const flux = num.map((m, i) => m * BigInt(Math.min(i + 1, 2 * n - 1 - i)))
      den *= BigInt(2 * n)
      for (let i = 0; i < num.length; i++)
        num[i] = BigInt(2 * n) * num[i] - flux[i] + (flux[i - 1] ?? 0n)
      assert.equal(
        num.reduce((x, y) => x + y, 0n),
        den,
      )
      massesKg = take(field.upwind({ massesKg, faces, volumesM3, seconds: t.durationS / n })).massesKg
      for (const [i, m] of massesKg.entries()) {
        const rational = Number(num[i]) / Number(den)
        assert.ok(m >= 0)
        near(m, rational, 'n=' + n + ' step=' + step + ' i=' + i)
        maxCellError = Math.max(maxCellError, Math.abs(m - rational))
      }
      near(sum(massesKg), 1)
    }
    const left = sum(massesKg.slice(0, n)),
      error = Math.abs(left - exactLeft)
    assert.ok(error < previous)
    previous = error
    refinements.push({ n, left, error })
  }
  assert.ok(previous <= 0.00088)
  near(t.expectedConservedKg, 1)
  near(t.expectedLeftAt32Kg, refinements.at(-1).left)
  report.transport = { passiveKg, exactLeft, maxCellError, refinements }
}

// A2.7. A complete pair exchange about a displaced origin. Compare the
// centre-of-mass decomposition and unresolved energy rather than reusing a solver.
{
  const impulse = take(field.impact({ normal: [1, 0, 0], point: [0, 1, 0] }, { unit: 'N*s', value: 1 }))
  vector(impulse.angularNms, [0, 0, -1], 'off-axis angular impulse')
  const collisions = [1, 0.5].map((x) => {
    const pair = take(
      field.collide({ massKg: 1, velocityMps: [1, 0, 0] }, { massKg: 1, velocityMps: zero }, [x, 0, 0]),
    )
    vector(pair.a.velocityMps, [1 - x, 0, 0], 'particle A')
    vector(pair.b.velocityMps, [x, 0, 0], 'particle B')
    near(pair.kineticJ, x === 1 ? 0.5 : 0.25)
    near(pair.kineticJ + pair.internalGainJ, 0.5)
    return { impulse: x, kineticJ: pair.kineticJ, internalGainJ: pair.internalGainJ }
  })
  const deposit = take(
    field.particleGrid(
      [zero, [2, 0, 0]],
      [
        {
          id: 'p',
          massKg: 4,
          velocityMps: [0, 3, 0],
          positionM: [0.5, 0, 0],
          weights: [
            { cell: 0, weight: 0.75 },
            { cell: 1, weight: 0.25 },
          ],
        },
      ],
    ),
  )
  vector(
    deposit.map((c) => c.massKg),
    [3, 1],
    'split',
  )
  near(sum(deposit.map((c) => c.positionMomentKgM[0])), 4 * 0.5)
  near(sum(deposit.map((c) => c.momentumNs[1])), 4 * 3)
  near(sum(deposit.map((c) => c.angularNms[2])), 4 * 0.5 * 3)
  near(sum(deposit.map((c) => c.kineticJ)), (4 * 9) / 2)
  const outflow = (velocityMps) =>
    field.upwind({
      seconds: 1,
      massesKg: [150],
      volumesM3: [32],
      faces: [
        { id: 'out', from: 0, to: 'outside', areaM2: 1, boundary: 'open', velocityMps, outsideKgM3: 0 },
      ],
    })
  const out = take(outflow(1))
  near(out.outflowKg, 150 / 32)
  near(out.massesKg[0], (150 * 31) / 32)
  reject(outflow(513), 'field.cfl')
  let row = Float64Array.of(0.1, 0.2, 0.3, 0.4)
  let maxResidual = 0
  for (let i = 0; i < 10000; i++) {
    row = take(field.periodicX(row, 4, i % 2 ? 0.25 : -0.25))
    assert.ok(row.every((x) => x >= 0))
    maxResidual = Math.max(maxResidual, Math.abs(sum(row) - 1))
  }
  assert.ok(maxResidual <= 1e-9)
  report.mechanics = { impulse, collisions, openRemainder: out.massesKg[0], maxResidual }
}

const s = raw.sand
function exchanges(unit, rule) {
  return ['lift', 'move', 'settle'].map((name, i) =>
    field.exchange(name, {
      from: s.order[i],
      to: s.order[i + 1],
      clock: domain.clock,
      owner,
      input: 'event',
      unit,
      rule: rule(name),
      quantity: 'mass',
      boundary: 'closed',
      preserve: ['mass', 'component', 'history'],
      timing: 'window',
    }),
  )
}
const stock = (unit, amount) =>
  field.inventory(
    owner,
    s.order.map((id, i) => ({ id, component: 'sand', unit, amount: i === 0 ? amount : 0 })),
  )
const event = {
  scope,
  origin: 'groundImpact',
  component: 'sand',
  clock: domain.clock,
  history: ['mark'],
}
function sand(forceN) {
  const impulse = take(
    field.impact(
      { normal: [1, 0, 0], point: zero },
      { unit: 'N', value: forceN, durationUs: s.durationUs },
    ),
  )
  const j = (forceN * s.durationUs) / 1e6
  near(impulse.impulseNs, j)
  const lift = j >= 1 ? s.liftG : 0
  const carried =
    lift * Math.min(1, (s.windMPerS * (s.coupledMs[2] - s.coupledMs[1])) / 1000 / s.cellSideM)
  const settled = carried * s.settleFraction
  const expected = [1000, 0, 0, 0]
  const law = field.sandRule({ minimumImpulseNs: 1, liftKg: s.liftG * 0.001, cellSideM: s.cellSideM })
  const steps = exchanges('kg', (id) => 'sand.' + id + '@1')
  const rules = Object.fromEntries(steps.map((e) => [e.rule, law]))
  const actions = steps.map(({ id }, i) => ({
    ...event,
    sequence: i + 1,
    exchange: id,
    baseRevision: i,
    fromUs: s.coupledMs[i] * 1000,
    toUs: s.coupledMs[i + 1] * 1000,
    amount: [impulse.impulseNs, s.windMPerS, s.settleFraction][i],
    unit: ['N*s', 'm/s', 'ratio'][i],
  }))
  let state = stock('kg', 1)
  const states = [state]
  const statesG = [expected.slice()]
  for (const [k, key] of s.requests.entries()) {
    const i = s.requests.indexOf(key)
    const change = take(field.transfer(state, [actions[i]], steps, { scope, owner, rules }))
    if (k === i) {
      const grams = [lift, carried, settled][i]
      expected[i] -= grams
      expected[i + 1] += grams
    } else {
      assert.equal(change.receipts[0].duplicate, true)
      assert.equal(change.state.revision, state.revision)
    }
    state = change.state
    states.push(state)
    if (k === 0) {
      const repeated = take(field.transfer(state, [actions[i]], steps, { scope, owner, rules }))
      assert.deepEqual(repeated.state, state)
      assert.equal(repeated.receipts[0].duplicate, true)
    }
    const g = state.balances.map((row) => row.amount * 1e3)
    vector(g, expected, key)
    near(sum(g), 1000)
    assert.deepEqual(g.map(Math.round), expected)
    statesG.push(g.map(Math.round))
  }
  return { j, statesG, states, state }
}

{
  const main = sand(s.forceN),
    weak = sand(9)
  near(s.expectedImpulseNs, main.j)
  assert.deepEqual(main.statesG, s.statesG)
  for (const row of weak.statesG) assert.deepEqual(row, [1000, 0, 0, 0])
  const plan = optics(s.extinctionAreaM2PerKg)
  const post = main.state
  const spray = (n, seed) => {
    const emitter = vfx.compileVfx(vfx.vfx('Dust', vfx.sparks('spray', n)))
    const shot = take(
      emitter.spawn(vfx.emission(vfx.space(domain.space, 'm'), [0.5, 0.5, 0.5], [0, 1, 0], seed)),
    )
    return take(shot.read(0.15)).layers[0].points
  }
  const points = spray(8, raw.profile.seed)
  assert.deepEqual(points, spray(64, raw.profile.seed).slice(0, 8))
  assert.notDeepEqual(points, spray(8, raw.profile.seed + 1))
  const opticalDepth = (g) => ((g / 1000) * s.extinctionAreaM2PerKg) / s.cellSideM ** 3
  const splits = []
  const transmissions = [2, 3].map((i) => {
    const grams = main.statesG[i][2]
    const state = main.states[i]
    for (const fraction of [1, 0.5, 0]) {
      const view = take(field.dustView(state, 'airB', 'sand', points, fraction))
      const amount = sum(view.points.map((p) => p.massKg)) + view.voxelKg
      assert.equal(view.points.length, 8 * fraction)
      assert.equal(view.revision, state.revision)
      near(amount, grams * 0.001)
      near(view.voxelKg, grams * 0.001 * (1 - fraction))
      const out = evaluate(plan, { airB: amount, cellVolume: s.cellSideM ** 3, sun: 1 }, view.revision)
      near(out.eye, Math.exp(-opticalDepth(grams)))
      near(out.direct, out.eye)
      splits.push({
        revision: view.revision,
        particles: view.points.length,
        voxelKg: view.voxelKg,
        transmission: out.eye,
      })
    }
    return splits.at(-1).transmission
  })
  vector(s.expectedTBeforeAfter, transmissions, 'fixture dust')
  const c = raw.cloud
  const stationary = { atUs: 0, windMps: 0, offsetM: 0 }
  const hit = (c.bottomM * c.sunDirection[0]) / c.sunDirection[1]
  near(c.expectedHitXM, hit)
  const trace = (centerM, depth = 1) =>
    take(
      field.cloudRay(
        { centerM, bottomM: c.bottomM, widthM: c.maskWidthM, periodM: c.periodM, depth },
        stationary,
        zero,
        c.sunDirection,
      ),
    )
  const mask = c.maskCentersM.map((center) => {
    const edge = hit - center
    const ray = trace(center)
    near(ray.hitXM, hit)
    near(ray.transmittance, edge >= -c.maskWidthM / 2 && edge < c.maskWidthM / 2 ? 1 / Math.E : 1)
    return ray.transmittance
  })
  vector(c.expectedMaskT, mask, 'fixture cloud')
  const sun = trace(hit, c.sunPathDepth).transmittance
  near(sun, 0.5)
  const direct = evaluate(
    plan,
    { airB: post.balances[2].amount, cellVolume: s.cellSideM ** 3, sun },
    post.revision,
  ).direct
  near(direct, Math.exp(-opticalDepth(main.statesG[3][2])) / 2)
  near(s.expectedWithCloud, direct)
  const offset = (c.accelerationMPerS2 * c.durationS ** 2) / 2
  near(c.expectedOffsetM, offset)
  for (const dt of [1, 0.5, 0.25]) {
    let motion = stationary
    for (let t = dt; t <= c.durationS; t += dt)
      motion = take(
        field.cloudOffset(motion, {
          fromUs: (t - dt) * 1e6,
          toUs: t * 1e6,
          endMps: c.accelerationMPerS2 * t,
        }),
      )
    near(motion.offsetM, offset)
  }
  for (const bins of [
    [0, 1],
    [1, 0],
  ]) {
    near(take(field.directionalLight({ bins }, [1, 0])), bins[0])
    near(take(field.directionalLight({ bins }, [0.5, 0.5])), 0.5)
  }
  reject(field.directionalLight({ mean: 0.5 }, [1, 0]), 'field.loss')
  report.sand = { j: main.j, statesG: main.statesG, transmissions, splits, hit, mask, direct, offset }
}

// A2.4 and A3.8. Quantize the ideal 60 Hz instants once, then count
// events in right-closed windows independently of the execution scheduler.
{
  const r = raw.rates
  const times = Array.from({ length: 6 }, (_, i) => Math.round(((i + 1) * 1e6) / 60))
  assert.deepEqual(r.atUs, times)
  const end = times.at(-1)
  const transfer = exchanges('g', () => 'carry@1')[0]
  report.rates = []
  for (const [index, hz] of r.consumerHz.entries()) {
    const cutoffs = Array.from({ length: Math.round((end * hz) / 1e6) }, (_, i) =>
      Math.round(((i + 1) * 1e6) / hz),
    )
    const expected = cutoffs.map(
      (t, i) => times.filter((u) => u > (cutoffs[i - 1] ?? 0) && u <= t).length,
    )
    const open = times.filter(
      (x) => x <= 50000 && x > (cutoffs.filter((t) => t <= 50000).at(-1) ?? 0),
    ).length
    assert.deepEqual(r.expectedBatchSizes[index], expected)
    assert.equal(r.pendingAt50000[index], open)
    const linked = take(
      field.linkTransfers([transfer], {
        owner,
        scope,
        rules: { 'carry@1': (e) => e.amount },
        resources: {
          producerHz: 60,
          consumerHz: hz,
          produce: (state, job) => {
            const i = times.indexOf(job.ticket.at)
            assert.ok(i >= 0)
            return [
              {
                ...event,
                baseRevision: state.revision,
                exchange: transfer.id,
                sequence: i + 1,
                amount: r.perEventG,
                unit: 'g',
                fromUs: times[i - 1] ?? 0,
                toUs: times[i],
              },
            ]
          },
        },
      }),
    )
    const executionPlan = take(
      execution.compileExecution(
        {
          version: 1,
          sources: {},
          maps: {},
          root: {
            kind: 'group',
            id: 'lab',
            pause: 'inherit',
            inputs: {},
            outputs: {},
            children: linked.units,
          },
        },
        linked.registry,
      ),
    )
    const world = take(
      worlds.openExecutionWorld(executionPlan, {
        scope,
        schema: linked.schema,
        state: stock('g', 1000),
        work: linked.work,
      }),
    )
    try {
      for (const [i, through] of [50000, end].entries()) {
        const update = take(world.advance({ seq: i + 1, clock: domain.clock, through }))
        for (const n of update.notices) assert.equal(n.receipt.status, 'committed')
        if (i === 0) assert.equal(world.read().state.pending.length, open)
      }
      const state = world.read().state
      const sizes = Array.from(
        { length: state.revision },
        (_, i) => state.receipts.filter((x) => x.revision === i + 1).length,
      )
      assert.deepEqual(sizes, expected)
      assert.deepEqual(
        state.receipts.map((x) => x.input.toUs),
        times,
      )
      assert.equal(state.pending.length, 0)
      assert.equal(state.balances[1].amount, r.perEventG * times.length)
      assert.equal(r.expectedTotalG, r.perEventG * times.length)
      report.rates.push({ hz, open, sizes, total: state.balances[1].amount })
    } finally {
      world.dispose()
    }
  }
}

// A3.9 and A3.10. Energy split and exact ODE solution of the delayed feedback.
{
  const h = raw.heat
  const { areaM2, absorptance, thresholdK, heatCapacityJPerK, latentJPerKg, vaporLimitKg, depthPerKg } =
    h
  const law = {
    areaM2,
    absorptance,
    thresholdK,
    heatCapacityJPerK,
    latentJPerKg,
    vaporLimitKg,
    depthPerKg,
  }
  const start = { temperatureK: h.startK, liquidKg: h.waterKg, vaporKg: 0, cloudKg: 0 }
  const light = { unit: 'W/m^2', value: h.irradianceWPerM2, seconds: h.durationS }
  const absorbed = light.value * light.seconds * areaM2 * absorptance
  const sensible = (thresholdK - start.temperatureK) * heatCapacityJPerK
  const evaporation = (absorbed - sensible) / latentJPerKg
  const cloud = evaporation - vaporLimitKg
  const water = [h.waterKg - evaporation, vaporLimitKg, cloud]
  const t = Math.exp(-cloud * depthPerKg)
  near(h.expectedAbsorbedJ, absorbed)
  near(h.expectedEvaporatedKg, evaporation)
  near(h.expectedReturnedJ, cloud * latentJPerKg)
  near(h.expectedNextT, t)
  vector(h.expectedLiquidVaporCloudKg, water, 'fixture water')
  const change = take(field.phaseChange(start, law, light))
  near(change.absorbedJ, absorbed)
  near(change.sensibleJ, sensible)
  near(change.evaporatedKg, evaporation)
  near(change.returnedJ, cloud * latentJPerKg)
  near(change.latentChangeJ, vaporLimitKg * latentJPerKg)
  near(change.absorbedJ, change.sensibleJ + change.returnedJ + change.latentChangeJ)
  vector([change.next.liquidKg, change.next.vaporKg, change.next.cloudKg], water, 'water')
  near(change.transmittance, 1)
  near(change.nextTransmittance, t)
  near(take(field.phaseChange(change.next, law, light)).absorbedJ, absorbed * t)
  near(take(field.phaseChange(start, { ...law, absorptance: 0 }, light)).absorbedJ, 0)
  near(take(field.phaseChange(start, law, { ...light, value: 0, drainKg: 0.1 })).evaporatedKg, 0)
  reject(field.phaseChange(start, law, { ...light, unit: 'lux' }), 'field.unit')
  const lagged = { ...law, vaporLimitKg: 0, absorptance: 1, depthPerKg: 1 }
  const refinements = []
  let previous = Infinity
  for (const n of [10, 20, 40]) {
    let column = { ...start, temperatureK: thresholdK }
    for (let step = 1; step <= n; step++) {
      const result = take(
        field.phaseChange(column, lagged, { ...light, value: latentJPerKg / areaM2, seconds: 1 / n }),
      )
      near(result.absorbedJ, result.returnedJ)
      near(result.absorbedJ, (latentJPerKg * Math.exp(-column.cloudKg)) / n)
      column = result.next
      near(column.liquidKg + column.vaporKg + column.cloudKg, 1)
    }
    const error = Math.abs(column.cloudKg - Math.log1p(1))
    assert.ok(error < previous)
    previous = error
    refinements.push({ n, error })
  }
  assert.ok(previous <= 0.0045)
  const { x } = operation.inputs({ x: z.number() })
  const fixed = take(field.fixedPoint(operation.math.add(0.25, operation.math.multiply(0.5, x)), 0))
  assert.ok(Math.abs(fixed.value - 0.25 / (1 - 0.5)) <= 2e-8)
  const cycle = field.fixedPoint(operation.math.subtract(1, x), 0)
  reject(cycle, 'field.convergence')
  assert.equal(cycle.error.context.evaluations, 32)
  report.heat = {
    absorbed,
    sensible,
    evaporation,
    water,
    returned: change.returnedJ,
    t,
    fixed,
    refinements,
  }
}

// A4.3 and 04D. On a periodic row at Courant 1/20 the k-step stencil
// is a binomial convolution. Compute its coefficients as exact integers
// with denominator 20^k, independently of either numerical path.
{
  const p = raw.profile
  const width = p.cellsPerTileSide * Math.cbrt(p.activeTiles)
  assert.equal(width, 32)
  const initial = Float64Array.from({ length: width ** 3 }, (_, i) => {
    const x = i % width,
      y = Math.floor(i / width) % width,
      z = Math.floor(i / (width * width))
    return (1 + ((x + 3 * y + 5 * z) % 8)) / 100
  })
  const spec = {
    scope,
    at: 0,
    revision: 0,
    originRevision: 0,
    counts: p.tiles,
    side: p.cellsPerTileSide,
    cellM: 1,
    origin: zero,
    unit: 'kg/m^3',
    missing: 'unknown',
  }
  const region = { start: zero, size: [width, width, width] }
  let grid = take(field.tiles(spec, { ...region, values: initial }))
  let flat = initial.slice(),
    scratch = new Float64Array(initial.length)
  const mass = (width ** 3 * 4.5) / 100
  const history = createHash('sha256')
  let maxError = 0,
    maxResidual = 0
  for (let k = 1; k <= p.frames / 3; k++) {
    const rows = new Array(8).fill(0n)
    let term = 19n ** BigInt(k)
    for (let i = 0; i <= k; i++) {
      rows[i % 8] += term
      if (i < k) term = (term * BigInt(k - i)) / (19n * BigInt(i + 1))
    }
    const den = 20n ** BigInt(k)
    assert.equal(
      rows.reduce((a, b) => a + b, 0n),
      den,
    )
    const expected = rows.map(
      (_, seed) =>
        Number(rows.reduce((a, b, j) => a + b * BigInt(1 + ((seed + 8 - j) % 8)), 0n)) /
        Number(den * 100n),
    )
    const old = flat
    flat = take(field.periodicX(flat, width, 0.05, scratch))
    scratch = old
    grid = take(
      grid.edit({
        scope,
        at: k * 3,
        baseRevision: k - 1,
        unit: spec.unit,
        pages: { ...region, periodicX: 0.05 },
      }),
    )
    assert.equal(grid.work.cells, initial.length)
    const root = take(grid.summary(2, zero))
    maxResidual = Math.max(maxResidual, Math.abs(root.sum - mass))
    assert.equal(root.count, initial.length)
    assert.equal(grid.pages.length, p.activeTiles)
    for (const {
      index: [tx, ty, tz],
      values,
    } of grid.pages) {
      for (let j = 0; j < values.length; j++) {
        const x = tx * 8 + (j % 8),
          y = ty * 8 + (Math.floor(j / 8) % 8),
          z = tz * 8 + Math.floor(j / 64)
        const cell = flat[x + width * (y + width * z)]
        if (!Object.is(cell, values[j]))
          assert.fail(JSON.stringify({ k, x, y, z, cell, page: values[j] }))
        maxError = Math.max(maxError, Math.abs(cell - expected[(x + 3 * y + 5 * z) % 8]))
      }
    }
    history.update(flat)
  }
  assert.ok(maxError <= 1e-12 && maxResidual <= 1e-9)
  report.periodic = {
    steps: p.frames / 3,
    cellsCompared: (p.frames / 3) * width ** 3,
    mass,
    maxResidual,
    maxError,
    stateSha256: history.digest('hex'),
  }
}

// A4.6. Count every representative. Larger explicit populations are capacity
// queries only. No buffers for the upper population bounds are allocated here.
{
  const q = raw.scale
  report.scale = q.population.map((n, i) => {
    const bytes = n * 8 * Float32Array.BYTES_PER_ELEMENT
    const weight = n / q.representatives
    assert.equal(q.expectedSingleBytes[i], bytes)
    assert.equal(q.expectedWeight[i], weight)
    const storage = take(field.particleStorage(n, 2 * bytes))
    assert.equal(storage.singleBytes, bytes)
    assert.equal(storage.peakBytes, 2 * bytes)
    reject(field.particleStorage(n, 2 * bytes - 1), 'field.capacity')
    const distribution = take(field.distribution(n, q.representatives))
    let count = 0
    for (let j = 0; j < q.representatives; j++) {
      const w = distribution.weight(j)
      assert.equal(w, weight)
      count += w
    }
    assert.equal(count, n)
    return { n, bytes, weight }
  })
}
const output = JSON.stringify(report, null, 2) + '\n'
if (process.argv[2]) writeFileSync(process.argv[2], output)
process.stdout.write(output)
