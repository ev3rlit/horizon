import test from 'node:test'
import assert from 'node:assert/strict'
import { vfx } from 'everlight-engine'
import * as domains from 'everlight-engine/domains'
import * as field from 'everlight-engine/field'
import * as execution from 'everlight-engine/execution'
import * as worlds from 'everlight-engine/worlds'
import * as observation from 'everlight-engine/observation'
import * as representation from '@everlight/rendering/representation'
import cases from '../../docs/features/virtualized-field/acceptance.cases.json' with { type: 'json' }
import { take, fails } from './transfer-fixture.js'

const sand = cases.sand
const clock = 'sim'
const domain = { axes: 'xyz', space: 'Room', unit: 'm', boundary: 'reject', clock } as const
const owner = 'matter',
  component = 'sand'
const near = (a: number, b: number) =>
  assert.ok(Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b)), [a, b].join(' vs '))
const positions = sand.order
const declarations = ['lift', 'move', 'settle'].map((name, i) =>
  field.exchange(name, {
    owner,
    clock,
    rule: 'sand.' + name + '@1',
    from: positions[i],
    to: positions[i + 1],
    input: ['contact', 'wind', 'settling'][i],
    quantity: 'mass',
    unit: 'kg',
    preserve: ['mass', 'component', 'history'],
    boundary: 'closed',
    timing: 'window',
  }),
)
const optics = field.dustOptics({
  domain,
  owner,
  source: positions[2],
  component,
  coefficientM2PerKg: sand.extinctionAreaM2PerKg,
  startM: [0, 0, 0],
  displacementM: [1, 0, 0],
})
const program = take(
  field.compile({
    fields: [
      ...optics.fields,
      ...positions
        .filter((id) => id !== positions[2])
        .map((id) =>
          field.define(id, {
            owner,
            domain: { ...domain, axes: id.startsWith('ground') ? 'xz' : 'xyz' },
            value: { quantity: 'mass', shape: 'scalar', unit: 'kg', support: 'cellTotal', component },
          }),
        ),
      field.define('contact', {
        owner: 'physics',
        domain,
        value: { quantity: 'impulse', shape: 'scalar', unit: 'N*s', support: 'point' },
      }),
      field.define('wind', {
        owner: 'weather',
        domain,
        value: { quantity: 'velocity', shape: 'scalar', unit: 'm/s', support: 'point' },
      }),
      field.define('settling', {
        owner,
        domain,
        value: { quantity: 'fraction', shape: 'scalar', unit: 'ratio', support: 'point' },
      }),
    ],
    outputs: optics.outputs,
    exchanges: declarations,
  }),
)
const law = field.sandRule({ minimumImpulseNs: 1, liftKg: sand.liftG / 1000, cellSideM: sand.cellSideM })
const rules = Object.fromEntries(declarations.map((d) => [d.rule, law]))

function simulation(forceN = sand.forceN, saved?: worlds.SavedExecutionWorld) {
  const scope = { id: 'east', generation: (saved?.execution.scope.generation ?? 0) + 1 }
  const group = take(
    program.link({
      owner,
      scope,
      rules,
      resources: {
        producerHz: 20,
        consumerHz: 20,
        produce: (_s, j) => {
          const t = j.ticket.at
          if (t < 100000 || t > 250000) return []
          const hit = domains.sweepSphere([0, 2, 0], [0, 1, 0], 0.25, [0, 0, 0], 1)
          assert.ok(hit)
          const { impulseNs } = take(
            field.impact(hit, { unit: 'N', value: forceN, durationUs: sand.durationUs }),
          )
          const i = Math.min((t - 100000) / 50000, 2)
          const first: field.TransferInput = {
            scope,
            origin: 'east/contact/1',
            sequence: 1,
            clock,
            component,
            exchange: 'lift',
            baseRevision: 0,
            fromUs: 0,
            toUs: sand.durationUs,
            amount: impulseNs,
            unit: 'N*s',
            history: ['contact:1'],
          }
          const affected = {
            ...first,
            sequence: i + 1,
            exchange: declarations[i].id,
            baseRevision: i,
            fromUs: sand.coupledMs[i] * 1000,
            toUs: sand.coupledMs[i + 1] * 1000,
            amount: [impulseNs, sand.windMPerS, sand.settleFraction][i],
            unit: ['N*s', 'm/s', 'ratio'][i],
          }
          return i === 1 ? [first, affected] : [affected]
        },
      },
    }),
  )
  const plan = take(
    execution.compileExecution(
      {
        version: 1,
        sources: {},
        maps: {},
        root: {
          kind: 'group',
          id: 'region',
          pause: 'inherit',
          inputs: {},
          outputs: {},
          children: group.units,
        },
      },
      group.registry,
    ),
  )
  const state = field.inventory(
    owner,
    positions.map((id, i) => ({ id, unit: 'kg', amount: sand.statesG[0][i] / 1000, component })),
  )
  return take(
    worlds.openExecutionWorld(plan, { scope, state, schema: group.schema, work: group.work }, saved),
  )
}
function tick(w: worlds.ExecutionWorld<field.TransferState>, n: number) {
  const r = take(w.advance({ seq: n, clock, through: n * 50000 }))
  for (const notice of r.notices)
    assert.equal(notice.receipt.status, 'committed', JSON.stringify(notice.receipt))
  return w.read()
}
const grams = (w: field.TransferState) => w.balances.map((b) => Math.round(1000 * b.amount))
const dust = vfx.compileVfx(vfx.vfx('Dust', vfx.sparks('spray', 8)))
function observe(commit: worlds.WorldCommit<field.TransferState>, fraction: number, sun: number) {
  const spray = take(dust.spawn(vfx.emission(vfx.space('Room', 'm'), [0, 0, 0], [0, 1, 0], 42)))
  const points = take(spray.read(commit.at / 1e6)).layers[0].points
  const part = take(field.dustView(commit.state, positions[2], component, points, fraction))
  const mass = part.voxelKg + part.points.reduce((a, b) => a + b.massKg, 0)
  const cellVolume = sand.cellSideM ** 3
  const fog = { startPerM: 0, slopePerM2: cases.fog.slopePerM2, lengthM: 1 }
  const values = {
    airB: mass,
    cellVolume,
    sun,
    fog,
    dust: {
      unit: 'kg/m^3',
      band: 'visible',
      coefficient: sand.extinctionAreaM2PerKg,
      origin: [0, 0, 0],
      size: [1, 1, 1],
      cellM: sand.cellSideM,
      values: [mass / cellVolume],
    } satisfies representation.MediumGrid,
  }
  const auth = observation.authorize({
    id: 'read',
    scope: commit.scope.id,
    generation: commit.scope.generation,
    fields: Object.keys(values),
    span: [commit.tick, commit.tick + 1],
  })
  const pin = take(
    observation.pin(
      {
        scope: commit.scope.id,
        generation: commit.scope.generation,
        source: 'live',
        revision: part.revision,
        at: commit.tick,
        committedThrough: commit.tick,
        values,
        producerClock: clock,
        frameOfReference: domain.space,
      },
      auth,
    ),
  )
  const reader = take(
    program.open({
      observation: pin,
      providers: { airB: { owner }, cellVolume: { owner }, sun: { owner: 'cloud' } },
    }),
  )
  try {
    const result = take(reader.read({}))
    assert.equal(result.revision, commit.state.revision)
    assert.deepEqual(result.evidence.direct.sources, ['airB', 'cellVolume', 'sun'])
    const medium = representation.medium(pin, 'dust')
    assert.equal(medium.version.revision, result.revision)
    const trace = medium.trace({ origin: [0, 0.5, 0.5], direction: [1, 0, 0] })
    assert.ok(
      typeof trace.transmission === 'number' && Math.abs(trace.transmission - result.values.eye) <= 1e-8,
    )
    near(
      trace.transmission,
      Math.exp(-Math.fround((mass / cellVolume) * sand.extinctionAreaM2PerKg) * sand.cellSideM),
    )
    for (const [i, endM] of cases.fog.endM.entries()) {
      const decision = take(
        field.decide(pin, cases.fog.threshold, (read, precision) =>
          field.linearFog(read.values.fog as typeof fog, endM, precision === 'current' ? 1 : undefined),
        ),
      )
      assert.equal(decision.revision, result.revision)
      assert.equal(decision.value, cases.fog.expectedT[i] >= cases.fog.threshold)
      if (endM === 0.5) assert.ok(decision.refined)
    }
    return { points: part.points.length, ...result.values }
  } finally {
    reader.release()
    pin.release()
    auth.revoke()
  }
}

test('A3.1–6 contact, inventory, particles, volume, fog, cloud and light share one timeline across snapshot/restore', () => {
  const world = simulation()
  assert.deepEqual(grams(tick(world, 1).state), sand.statesG[0])
  const lifted = tick(world, 2)
  assert.deepEqual(grams(lifted.state), sand.statesG[1])
  const b = tick(world, 3)
  assert.deepEqual(grams(b.state), sand.statesG[2])
  assert.equal(b.state.receipts[0].input.amount, sand.expectedImpulseNs)
  assert.equal(b.state.receipts.filter((r) => r.input.exchange === 'lift').length, 1)
  const saved = take(world.snapshot())
  const all = observe(b, 1, 1),
    half = observe(b, 0.5, 1)
  assert.equal(all.points, 8)
  assert.equal(half.points, 4)
  near(all.eye, sand.expectedTBeforeAfter[0])
  near(half.eye, all.eye)
  assert.deepEqual(saved, take(world.snapshot()))
  const restored = simulation(sand.forceN, JSON.parse(JSON.stringify(saved)))
  const deposited = tick(restored, 4)
  assert.deepEqual(grams(deposited.state), sand.statesG[3])
  const clear = observe(deposited, 0, 1)
  near(clear.eye, sand.expectedTBeforeAfter[1])
  const motion = take(
    field.cloudOffset(
      { atUs: 0, offsetM: 0, windMps: 50 },
      { fromUs: 0, toUs: deposited.at, endMps: 50 },
    ),
  )
  const slab = { centerM: 65, widthM: 8, bottomM: 100, depth: cases.cloud.sunPathDepth }
  const shadow = take(field.cloudRay(slab, motion, [0, 0, 0], [0.6, 0.8, 0]))
  assert.equal(shadow.atUs, deposited.at)
  near(shadow.transmittance, 0.5)
  const dark = observe(deposited, 0.5, shadow.transmittance)
  near(dark.direct, sand.expectedWithCloud)
  near(dark.eye, clear.eye)
  const repeated = tick(restored, 5)
  assert.deepEqual(grams(repeated.state), sand.statesG[4])
  assert.equal(repeated.state.revision, deposited.state.revision)
  tick(world, 4)
  assert.deepEqual(tick(world, 5).state, repeated.state)
  world.dispose()
  restored.dispose()
  const weak = simulation(9)
  tick(weak, 1)
  assert.deepEqual(grams(tick(weak, 2).state), sand.statesG[0])
  weak.dispose()
})

test('A1.4/A3.5 nonperiodic projected mask, time integration and two camera positions', () => {
  const c = cases.cloud
  const start = { atUs: 0, offsetM: 0, windMps: 0 }
  const integrated = take(field.cloudOffset(start, { fromUs: 0, toUs: 2e6, endMps: 2 }))
  near(integrated.offsetM, c.expectedOffsetM)
  const mid = take(field.cloudOffset(start, { fromUs: 0, toUs: 1e6, endMps: 1 }))
  assert.deepEqual(integrated, take(field.cloudOffset(mid, { fromUs: 1e6, toUs: 2e6, endMps: 2 })))
  fails(field.cloudOffset(integrated, { fromUs: 1e6, toUs: 2e6, endMps: 2 }), 'field.stale')
  for (const [i, center] of c.maskCentersM.entries()) {
    const slab = { centerM: center - 2, widthM: c.maskWidthM, bottomM: c.bottomM, depth: 1 }
    const a = take(field.cloudRay(slab, integrated, [0, 0, 0], [0.6, 0.8, 0]))
    const b = take(field.cloudRay(slab, integrated, [75, 0, 0], [0, 1, 0]))
    near(a.hitXM, c.expectedHitXM)
    near(a.transmittance, c.expectedMaskT[i])
    assert.deepEqual(a, b)
  }
  const repeat = { centerM: -27, widthM: 8, bottomM: 100, depth: 1 }
  near(take(field.cloudRay(repeat, integrated, [0, 0, 0], [0.6, 0.8, 0])).transmittance, 1)
  near(
    take(field.cloudRay({ ...repeat, periodM: 100 }, integrated, [0, 0, 0], [0.6, 0.8, 0]))
      .transmittance,
    1 / Math.E,
  )
})

test('A3.7 the mean preserves far-field illumination and loses directional reflection', () => {
  for (const bins of [
    [1, 0],
    [0, 1],
  ]) {
    near(take(field.directionalLight({ bins }, [0.5, 0.5])), 0.5)
    near(take(field.directionalLight({ bins }, [1, 0])), bins[0])
  }
  near(take(field.directionalLight({ mean: 0.5 }, [0.5, 0.5])), 0.5)
  fails(field.directionalLight({ mean: 0.5 }, [1, 0]), 'field.loss')
})
