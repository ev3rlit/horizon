import assert from 'node:assert/strict'
import test from 'node:test'
import { operation, physics } from 'everlight-engine'
import { frequency } from 'everlight-engine/composition'
import { compileExecution, type Stamp } from 'everlight-engine/execution'
import {
  axis,
  lattice,
  point,
  space,
  compileSurface,
  readSurface,
  scalarField,
  surface,
  surfacePort,
} from 'everlight-engine/field'
import { issue, ok, type Result } from 'everlight-engine/result'
import { transform, quat, type Vec3, type Mat4 } from 'everlight-engine/spatial'
import { time } from 'everlight-engine/time'
import { quantity } from 'everlight-engine/units'
import { skeleton } from '@everlight/articulation'
import { contact } from '@everlight/contact'
import { motion } from '@everlight/motion'
import { interaction } from '@everlight/motion-interaction'
import { openMotion } from '@everlight/motion-runtime'
import { pose } from '@everlight/pose'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const deck = space('Road', 'm'),
  delay = 200000,
  scope = { id: 'rider', generation: 1 }
const origin: Vec3 = [0, 0, 0],
  up: Vec3 = [0, 1, 0]
const along = (x: number) => transform.translation([x, 0, 0])
const position = (m: Mat4) => transform.applyPoint(m, origin)
function near(a: number, b: number, epsilon = 1e-9) {
  assert.ok(Math.abs(a - b) <= epsilon, JSON.stringify([a, b]))
}
function close(p: Vec3, q: Vec3, epsilon = 1e-9) {
  p.forEach((x, i) => near(x, q[i], epsilon))
}

// Movement outputs are same-turn stamps. Wind is held, and the source observation
// timestamp (not packet arrival) is checked before publishing the entire turn.
const when = frequency(2),
  clock = 'sim',
  through = 500000
const plan = value(
  compileExecution(
    {
      version: 1,
      maps: {},
      sources: { wind: { clock, contract: 'speed' } },
      root: {
        kind: 'group',
        id: 'journey',
        inputs: { wind: { port: 'wind' } },
        pause: 'inherit',
        outputs: {},
        children: [
          { kind: 'unit', id: 'move', work: 'move', clock, when, reads: {} },
          {
            kind: 'unit',
            id: 'resolve',
            work: 'resolve',
            clock,
            when,
            reads: {
              body: { mode: 'same', from: { child: 'move', port: 'body' } },
              handle: { mode: 'same', from: { child: 'move', port: 'handle' } },
              wind: { mode: 'hold', from: { port: 'wind' } },
            },
          },
        ],
      },
    },
    {
      contracts: { frame: 'value', speed: 'value' },
      work: {
        move: {
          executor: 'cpu',
          writes: [],
          effects: [],
          inputs: {},
          outputs: { body: 'frame', handle: 'frame' },
        },
        resolve: {
          executor: 'cpu',
          writes: ['contacts'],
          effects: [],
          inputs: { body: 'frame', handle: 'frame', wind: 'speed' },
          outputs: {},
        },
      },
    },
  ),
)
function observe(skew: number, age: number | null, missing?: 'body' | 'handle') {
  const source = { id: 'weather', generation: 2 },
    published: number[][] = []
  const at = age === null ? null : through - age
  const inputs: Stamp[] =
    at === null
      ? []
      : [{ scope: source, clock, source: ['wind'], at: Math.min(at, through), revision: 1 }]
  const observations = new Map([[1, at]])
  let pending: number[] = []
  const session = value(
    plan.open({
      scope,
      sources: { wind: { source: ['wind'], scope: source } },
      initial: {},
      authorize: () => ok({ contacts: 'contacts' }),
      prepare({ ticket, work, reads }) {
        if (work === 'move') {
          const stamp = (port: string, revision: number, offset: number) => ({
            scope,
            clock,
            source: [...ticket.path, port],
            at: ticket.at + offset,
            revision,
          })
          return {
            status: 'ready',
            outputs: [stamp('body', 3, 0), stamp('handle', 7, skew)].filter(
              (s) => s.source.at(-1) !== missing,
            ),
          }
        }
        const wind = reads.wind as Stamp,
          body = reads.body as Stamp,
          handle = reads.handle as Stamp
        const measured = observations.get(wind.revision)
        if (measured == null) throw Error('unexpected unbound wind observation')
        try {
          const sampled = time.resample([{ at: measured, value: 2 }], ticket.at, 'hold', delay)
          pending = [body.at, handle.at, body.revision, handle.revision, sampled.age]
        } catch (error) {
          if (!(error instanceof RangeError)) throw error
          return {
            status: 'failed',
            retry: false,
            error: issue('animation.inputAge', { kind: 'rejection' }),
          }
        }
        return { status: 'ready', outputs: [] }
      },
      commit() {
        published.push(pending)
        return { status: 'committed', warnings: [] }
      },
      discard() {
        pending = []
      },
    }),
  )
  const report = value(session.advance({ scope, clock, seq: 1, through, inputs, cuts: {} }))
  session.dispose()
  return { report, published }
}
test('E | same-microsecond body and handle, wind observation age and initial wait gate publication', () => {
  for (const age of [0, delay])
    assert.deepEqual(observe(0, age).published, [[through, through, 3, 7, age]])
  for (const [result, code] of [
    [observe(-1, 0), 'execution.output'],
    [observe(1, 0), 'execution.output'],
    [observe(0, 0, 'body'), 'execution.missing'],
    [observe(0, 0, 'handle'), 'execution.missing'],
    [observe(0, -1), 'animation.inputAge'],
    [observe(0, delay + 1), 'animation.inputAge'],
  ] as const) {
    assert.deepEqual(result.published, [])
    assert.equal(result.report.notices.length, 1)
    const receipt = result.report.notices[0].receipt
    assert.equal(receipt.status, 'failed')
    assert.equal(receipt.error.code, code)
    assert.deepEqual(result.report.notices[0].outputs, [])
  }
  const wait = observe(0, null)
  assert.deepEqual(wait.published, [])
  assert.equal(wait.report.waiting[0].reason, 'input')
  assert.equal(wait.report.notices.length, 0)
})
function limb(name: string, height: number, z: number, length: number) {
  return [
    skeleton.joint(name, null, { translation: [0, height, z] }),
    skeleton.joint(name + 'B', name, { translation: [length, 0, 0] }),
    skeleton.joint(name + 'C', name + 'B', { translation: [length, 0, 0] }),
  ]
}
const chain = (id: string) => [id, id + 'B', id + 'C'] as const
const sides = [-0.2, 0.2]
test('E | two rider builds on flat and inclined surfaces resolve both hands and both feet in one pose', () => {
  const body = along(10),
    bike = along(11)
  for (const [shoulder, arm, hip, leg] of [
    [1.5, 1, 1.2, 0.8],
    [1.25, 0.75, 1, 0.7],
  ]) {
    const rig = skeleton.define(
      'Rider',
      sides.flatMap((z, i) => [...limb('arm' + i, shoulder, z, arm), ...limb('leg' + i, hip, z, leg)]),
    )
    for (const slope of [0, 0.5]) {
      const terrain = compileSurface(
        surface(
          scalarField(lattice(deck, axis(10, 11, 2), axis(-1, 1, 2)), 'm', [0, slope, 0, slope]),
          quantity('m', 0.1),
        ),
      )
      let local = pose.rest(rig)
      const goals = new Map<string, Vec3>()
      for (const [i, z] of sides.entries()) {
        const hand = transform.applyPoint(transform.relative(body, bike), [0, 1.5, z])
        close(hand, [1, 1.5, z])
        const plan = value(
          operation.compile(readSurface('ground', 10.25, z), {
            ports: { ground: surfacePort(terrain) },
          }),
        )
        const hit = value(operation.execute(plan, {}))
        const foot = transform.applyPoint(
          transform.inverse(body),
          contact.predict(hit.position, hit.normal, 0.05),
        )
        close(foot, slope ? [0.22763932, 0.16972136, z] : [0.25, 0.05, z], 5e-9)
        for (const [id, goal, pole] of [
          ['arm' + i, hand, [0, 0, 1]],
          ['leg' + i, foot, [1, 0, 0]],
        ] as const) {
          const solved = pose.reachWithReport(chain(id), goal, pole, 'reject', local)
          near(solved.residual, 0)
          local = solved.value
          goals.set(id + 'C', goal)
        }
      }
      const resolved = pose.forward(local)
      assert.equal(goals.size, 4)
      for (const [key, goal] of goals) close(position(pose.at(key, resolved)), goal)
    }
  }
})
test('E | unreachable goals clamp to two metres or reject the entire pose and outbox candidate', () => {
  const initial = pose.rest(skeleton.define('Arm', limb('arm', 0, 0, 1)))
  for (const distance of [3, 5]) {
    const goal: Vec3 = [distance, 0, 0]
    const clamped = pose.reachWithReport(chain('arm'), goal, up, 'clamp', initial)
    close(clamped.actual, [2, 0, 0])
    near(clamped.residual, distance - 2)
    const candidate = openMotion(
      {
        hz: 60,
        revision: 'rig-1',
        initial,
        step(before) {
          return {
            state: pose.reach(chain('arm'), goal, 'reject', before, up),
            events: [{ id: 'grip', payload: goal }],
          }
        },
      },
      scope,
    )
    const before = candidate.read()
    assert.throws(() => candidate.advance(16667, 1))
    assert.deepEqual(candidate.read(), before)
    candidate.dispose()
  }
})
const p = (x: number, z = 0) => point(deck, x, z)
const barrier = physics.compileController(
  physics.controller(
    'Rider',
    deck,
    quantity('m', 0.4),
    physics.slide(),
    physics.block('wall', p(1, -2), p(2, 2)),
  ),
)
const rider = { id: 'rider', generation: 1 },
  bike = { id: 'bike', generation: 1 }
const grip = { anchor: 'seat', holder: rider, revision: 3 }
function mount(targetX: number, correct: boolean, wall: boolean, handResidual = 0, yawError = 0) {
  const seat = along(targetX),
    reservation = interaction.reserve(grip, bike, 2)
  const corrections: number[] = []
  let body = { owner: rider.id, tick: 0, matrix: transform.identity() }
  for (const tick of [1, 2]) {
    const intent = along(0.5)
    const warped = correct
      ? motion.warp(
          { placement: body.matrix, remaining: along((2 - tick) * 0.5), at: tick - 1, end: 2, dt: 1 },
          seat,
          intent,
        )
      : intent
    corrections.push(position(warped)[0] - 0.5)
    const current = position(body.matrix)[0],
      desired = position(motion.applyRoot(body.matrix, warped))[0]
    const accepted = wall ? value(barrier.move(p(current), p(desired))).position.x : desired
    body = motion.applyRoot(
      { approved: true, owner: rider.id, tick, matrix: along(accepted - current) },
      body,
    )
  }
  const placed = position(body.matrix),
    heading = quat.fromAxisAngle(up, yawError)
  const within =
    contact.detect(placed, position(seat), 0.001) &&
    contact.detect([handResidual, 0, 0], origin, 0.001) &&
    // Compare half-angle cosines directly so the inclusive 0.1° boundary survives rounding.
    Math.abs(quat.dot(heading, quat.identity())) >= Math.cos(Math.PI / 3600)
  const result = interaction.commit(
    grip,
    reservation,
    [rider, bike],
    within ? [rider, bike] : [rider],
    body.tick,
  )
  return { placed, corrections, ...result }
}
test('E | split loop deltas, collision-approved placement and two-step seat correction gate ownership', () => {
  const out = motion.delta(along(0.9), along(1)),
    back = motion.delta(along(0), along(0.1))
  for (const direction of [1, -1] as const)
    near(
      position(
        motion.accumulate([
          { delta: out, direction },
          { delta: back, direction },
        ]),
      )[0],
      direction * 0.2,
    )
  near(
    position(
      motion.accumulate([
        { delta: out, direction: 1 },
        { delta: out, direction: -1 },
      ]),
    )[0],
    0,
  )
  const request = motion.extractRoot({ x: true }, { start: along(0), previous: along(0) }, along(1))
  near(value(barrier.move(p(0), p(position(request.intent)[0]))).position.x, 0.6)
  close(position(request.residual), origin)
  assert.deepEqual(mount(1, true, false), mount(1, false, false))
  const success = mount(1.2, true, false)
  for (const dx of success.corrections) near(dx, 0.1)
  close(success.placed, [1.2, 0, 0])
  assert.equal(success.effects.length, 1)
  assert.deepEqual(success.grip.holder, bike)
  const blocked = mount(1.2, true, true)
  close(blocked.placed, [0.6, 0, 0])
  assert.deepEqual(blocked.effects, [])
  assert.deepEqual(blocked.grip, grip)
  assert.equal(mount(1, true, false, 0.001).effects.length, 1)
  assert.equal(mount(1, true, false, 0.001001).effects.length, 0)
  assert.equal(mount(1, true, false, 0, Math.PI / 1800).effects.length, 1)
  assert.equal(mount(1, true, false, 0, (0.101 * Math.PI) / 180).effects.length, 0)
})
