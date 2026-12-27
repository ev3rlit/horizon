// node --import tsx --test --test-reporter=spec docs/features/cinematic-engine/analysis-camera.probe.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'
import { compileProjection, orthographic, perspective, cameraAt } from 'everlight-engine/core'
import { camera, sceneNodeSchema } from 'everlight-engine/scene'
import { applyProjection, createCamera, pixelScale } from '../../../packages/scene/src/camera.ts'
import { validateCamera } from '../../../packages/rendering/src/host/index.ts'
import { historyStep } from '../../../packages/rendering/src/features/temporal/policy.ts'
import { arrive, atRest, follow, tick } from '../../../examples/passage/walk.ts'
import { chase, startJourney } from '../../../examples/passage/vehicle.ts'
import config from '../../../examples/passage/vite.config.ts'

test('C2 · lens type and angle units must survive the bridge', (t) => {
  const bounds = { near: 0.1, far: 500 }
  const ortho = orthographic(8)
  const node = sceneNodeSchema.parse(camera('map', ortho, bounds))
  const flat = createCamera(compileProjection(node.projection, 16 / 9, bounds))
  assert.equal(pixelScale(flat, 1080) * 2, 270)
  assert.throws(
    () => applyProjection(flat, compileProjection(perspective(46), 16 / 9, bounds)),
    TypeError,
  )
  const base = { position: [0, 0, 0], rotation: [0, 0, 0, 1], near: 0.1 }
  assert.throws(() => validateCamera({ ...base, projection: ortho }), /field of view/)
  assert.throws(() => validateCamera({ ...base, fov: 46 }), /field of view/)
  const fov = validateCamera({ ...base, fov: (46 * Math.PI) / 180 }).fov
  // 1 degree and 1 radian both pass the numeric range checks.
  const fromCore = compileProjection(perspective(1), 16 / 9, bounds).projection.fov
  const accidental = validateCamera({ ...base, fov: fromCore }).fov
  assert.equal(accidental, 1)
  const keys = [0, 1].map((at) => ({ at, eye: [0, 1, 2], target: [0, 1, 0], fov: 46 }))
  assert.equal(cameraAt(keys, 0.5).fov, 46)
  t.diagnostic(
    JSON.stringify({
      core: import.meta.resolve('everlight-engine/core').split('/').slice(-3),
      fov,
      accidentalDegrees: (accidental * 180) / Math.PI,
    }),
  )
})

const flat = () => 8
const hill = (_, z) => (z > 2 ? 11 : 8)
test('C3 · two observers reading one walker can share lift without advancing a tick', (t) => {
  const actor = { ...arrive(), heading: 0 }
  const base = follow(structuredClone(actor), flat)
  const before = structuredClone(actor)
  const lifted = follow(actor, hill)
  const changed = Object.keys(before).filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(actor[key]),
  )
  assert.deepEqual(changed, ['lift'])
  assert.equal(actor.time, before.time)
  const after = follow(actor, flat)
  assert.deepEqual(after, lifted)
  assert.ok(after.position[1] > base.position[1])
  const initial = actor.lift
  tick(actor, atRest, 1 / 60, flat)
  assert.ok(actor.lift < initial)
  const passenger = startJourney(flat)
  passenger.heading = 0
  const original = structuredClone(passenger)
  chase(passenger, hill)
  assert.ok(passenger.lift > 0)
  assert.deepEqual(passenger.bike, original.bike)
  t.diagnostic(
    JSON.stringify({
      baseY: base.position[1],
      afterY: after.position[1],
      initial,
      afterTick: actor.lift,
    }),
  )
})

test('C4 · a narrow ridge between boom samples can block the line of sight', (t) => {
  const actor = { ...arrive(), heading: 0 }
  const queries = []
  const narrow = (_, z) => (Math.abs(z - 3.1) < 0.025 ? 12 : 8)
  const eye = follow(actor, (x, z) => {
    queries.push(z)
    return narrow(x, z)
  })
  assert.deepEqual(eye, follow({ ...arrive(), heading: 0 }, flat))
  const u = 3.1 / eye.position[2]
  const y = eye.target[1] + u * (eye.position[1] - eye.target[1])
  assert.ok(y < narrow(0, 3.1))
  assert.ok(Math.min(...queries.map((z) => Math.abs(z - 3.1))) > 0.025)
  t.diagnostic(JSON.stringify({ queries: queries.length, y, ground: narrow(0, 3.1) }))
})

test('C5 · delayed view A can read view B cast inputs from a shared production', async (t) => {
  const entry = fileURLToPath(new URL('../../../examples/passage/scene.ts', import.meta.url))
  const {
    module: { production },
  } = await runnerImport(entry, { configFile: false, resolve: config.resolve })
  async function inspect(shared) {
    const a = production(),
      b = shared ? a : production()
    a.survey(flat)
    if (!shared) b.survey(flat)
    const read = () => a.module.inputs['cast.bike']()
    const gate = Promise.withResolvers()
    let submitted
    const pending = a.drawAt(
      {
        update: () => gate.promise,
        render: (frame) => {
          submitted = { time: frame.time, bike: read() }
        },
      },
      44.99,
      45,
    )
    const expected = read()
    await b.drawAt({ update() {}, render() {} }, 107.99, 108)
    const other = b.module.inputs['cast.bike']()
    gate.resolve()
    await pending
    assert.equal(submitted.time, 45)
    assert.notDeepEqual(expected, other)
    assert.deepEqual(submitted.bike, shared ? other : expected)
    return { shared, expected, submitted }
  }
  t.diagnostic(JSON.stringify([await inspect(true), await inspect(false)]))
})

test('C6 · an edit boundary, advancing time and a seek have different histories', async (t) => {
  const entry = fileURLToPath(new URL('../../../examples/passage/scene.ts', import.meta.url))
  const {
    module: { production },
  } = await runnerImport(entry, { configFile: false, resolve: config.resolve })
  const film = production()
  film.survey(flat)
  const transition = (time, continuity) => ({
    time,
    continuity,
    sameScope: true,
    sameProjectionModel: true,
    scale: [1, 1],
  })
  const rows = []
  for (const [last, time, kind] of [
    [108 - 1 / 60, 108, 'continuous'],
    [108, 108.1, 'seek'],
    [108, 108.1, 'continuous'],
    [108, 108.4, 'continuous'],
  ]) {
    const policy = historyStep(transition(last, 'continuous'), transition(time, kind))
    await film.drawAt(
      {
        update() {},
        render(frame) {
          rows.push({ kind, last, time, cut: frame.cut, policy: policy.cut })
        },
      },
      last,
      time,
    )
  }
  assert.equal(rows[1].cut, rows[2].cut)
  assert.notEqual(rows[1].policy, rows[2].policy)
  t.diagnostic(JSON.stringify(rows))
})
