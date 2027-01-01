import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as field from 'everlight-engine/field'
import * as operation from 'everlight-engine/operation'
import cases from '../../docs/features/virtualized-field/acceptance.cases.json' with { type: 'json' }
import { take, fails } from './transfer-fixture.js'

const near = (a: number, b: number) =>
  assert.ok(Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b)), [a, b].join(' vs '))

test('A2.7 contact impulse conserves both momenta and accounts for inelastic loss', () => {
  const hit = { point: [0, 1, 0], normal: [1, 0, 0] } as const
  const load = take(field.impact(hit, { unit: 'N', value: 10, durationUs: 100000 }))
  assert.deepEqual(load.angularNms, [0, 0, -1])
  assert.deepEqual(load, take(field.impact(hit, { unit: 'N*s', value: 1 })))
  const a = { massKg: 1, velocityMps: [1, 0, 0] } as const
  const b = { massKg: 1, velocityMps: [0, 0, 0] } as const
  const elastic = take(field.collide(a, b, load.linearNs))
  assert.deepEqual(elastic, { a: b, b: a, kineticJ: 0.5, internalGainJ: 0 })
  const inelastic = take(field.collide(a, b, [0.5, 0, 0]))
  assert.deepEqual(inelastic.a.velocityMps, [0.5, 0, 0])
  assert.deepEqual(inelastic.b.velocityMps, [0.5, 0, 0])
  near(inelastic.kineticJ, 0.25)
  near(inelastic.internalGainJ, 0.25)
  fails(field.collide(a, b, [1.1, 0, 0]), 'field.balance')
  fails(field.impact({ ...hit, normal: [2, 0, 0] }, { unit: 'N*s', value: 1 }), 'field.support')
})

test('A2.7 opposite velocities retain kinetic energy with zero net momentum and reject invalid moments', () => {
  const centers = [
    [0, 0, 0],
    [1, 0, 0],
  ] as const
  const p: field.ParticleShare = {
    id: 'left',
    massKg: 0.5,
    velocityMps: [-1, 0, 0],
    positionM: [0.25, 0, 0],
    weights: [
      { cell: 0, weight: 0.75 },
      { cell: 1, weight: 0.25 },
    ],
  }
  const q: field.ParticleShare = { ...p, id: 'right', velocityMps: [1, 0, 0] }
  const cells = take(field.particleGrid(centers, [p, q]))
  for (const c of cells) {
    assert.deepEqual(c.momentumNs, [0, 0, 0])
    near(c.kineticJ, c.massKg / 2)
  }
  near(cells[0].positionMomentKgM[0] + cells[1].positionMomentKgM[0], 0.25)
  near(cells[0].kineticJ + cells[1].kineticJ, 0.5)
  fails(field.particleGrid(centers, [p, p]), 'field.overlap')
  fails(field.particleGrid(centers, [{ ...p, weights: [{ cell: 0, weight: 1 }] }]), 'field.balance')
})

test('A3.9 irradiation, heat, water and lagged cloud response keep separate energy and mass ledgers', () => {
  const h = cases.heat
  const initial = { temperatureK: h.startK, liquidKg: h.waterKg, vaporKg: 0, cloudKg: 0 }
  const lamp = { unit: 'W/m^2', value: h.irradianceWPerM2, seconds: h.durationS } as const
  const result = take(field.phaseChange(initial, h, lamp))
  near(result.transmittance, 1)
  near(result.absorbedJ, h.expectedAbsorbedJ)
  near(result.sensibleJ, 1000)
  near(result.evaporatedKg, h.expectedEvaporatedKg)
  near(result.latentChangeJ, 1200)
  near(result.returnedJ, h.expectedReturnedJ)
  near(result.residualJ, 0)
  near(result.next.temperatureK, h.thresholdK)
  for (const [i, m] of [result.next.liquidKg, result.next.vaporKg, result.next.cloudKg].entries())
    near(m, h.expectedLiquidVaporCloudKg[i])
  near(result.nextTransmittance, h.expectedNextT)
  const after = take(field.phaseChange(result.next, h, lamp))
  near(after.incidentJ, h.expectedNextT * h.irradianceWPerM2)
  const noHeat = take(field.phaseChange(initial, { ...h, absorptance: 0 }, { ...lamp, drainKg: 0.2 }))
  near(noHeat.absorbedJ, 0)
  near(noHeat.next.vaporKg, 0)
  near(noHeat.next.liquidKg, 0.8)
  fails(field.phaseChange(initial, h, { ...lamp, unit: 'lx' as 'W/m^2' }), 'field.unit')
  fails(field.phaseChange(initial, h, { ...lamp, drainKg: 1.5 }), 'field.schema')
  assert.equal(initial.liquidKg, 1)
})

test('A3.10 fixed points run inside a private operation session, rejection cannot publish a candidate', () => {
  const { x } = operation.inputs({ x: z.number() })
  const stable = operation.math.add(0.25, operation.math.multiply(0.5, x))
  const result = take(field.fixedPoint(stable, 0))
  assert.ok(Math.abs(result.value - 0.5) <= 2e-8 && result.residual <= 1e-8 && result.evaluations <= 32)
  const cycle = field.fixedPoint(operation.math.subtract(1, x), 0)
  fails(cycle, 'field.convergence')
  if (!cycle.ok) assert.equal(cycle.error.context.evaluations, 32)
})

test('A3.10 lagged phase change converges to log(1+t) as the timestep shrinks', () => {
  const law = { ...cases.heat, vaporLimitKg: 0, depthPerKg: 1, absorptance: 1 }
  let previous = Infinity
  for (const n of [10, 20, 40]) {
    let water = { temperatureK: law.thresholdK, liquidKg: 1, vaporKg: 0, cloudKg: 0 }
    for (let k = 0; k < n; k++) {
      const r = take(
        field.phaseChange(water, law, { unit: 'W/m^2', value: law.latentJPerKg, seconds: 1 / n }),
      )
      near(r.absorbedJ, r.returnedJ)
      water = r.next
      near(water.liquidKg + water.cloudKg, 1)
    }
    const error = Math.abs(water.cloudKg - Math.log(2))
    assert.ok(error < previous)
    previous = error
  }
  assert.ok(previous < 0.0045)
})
