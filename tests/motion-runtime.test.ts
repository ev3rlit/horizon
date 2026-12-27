import test from 'node:test'
import assert from 'node:assert/strict'
import { openMotion, animation, stream, type Request } from '@everlight/motion-runtime'
import { inspect } from '@everlight/motion-inspect'
import { dynamics, type Particle } from '@everlight/dynamics'
import { interaction } from '@everlight/motion-interaction'
import { time } from 'everlight-engine/time'
import { compileAnimationSource } from 'everlight-engine/animation'
import { EngineFault, issue } from 'everlight-engine/result'
import { garden, reedRecipe } from '../examples/motion/reed.js'
import { readFileSync } from 'node:fs'

const scope = { id: 'garden', generation: 1 }
test('F • retry the same private tick once and release its single outbox record', () => {
  const attempts: number[] = []
  const model = {
    initial: 0,
    hz: 60,
    revision: '1',
    transient: ['sample.busy'],
    step: (before: number, tick: number) => {
      attempts.push(tick)
      if (attempts.length === 1) throw new EngineFault(issue('sample.busy'))
      return { state: before + 1, events: [{ id: 'first', payload: tick }] }
    },
  }
  const session = openMotion(model, scope)
  assert.throws(() => session.advance(16667, 1), /sample.busy/)
  assert.equal(session.read().tick, 0)
  assert.throws(() => session.snapshot())
  session.advance(16667, 1)
  assert.deepEqual(attempts, [1, 1])
  assert.deepEqual(session.read(), { tick: 1, state: 1, pending: [{ id: 'first', payload: 1 }] })
  const saved = session.snapshot()
  const restored = openMotion(model, { ...scope, generation: 2 }, saved)
  assert.deepEqual(restored.read(), session.read())
  restored.acknowledge(['first'])
  assert.equal(restored.read().pending.length, 0)
  assert.throws(() =>
    openMotion(
      model,
      { ...scope, generation: 2 },
      { ...saved, pending: [...saved.pending, ...saved.pending] },
    ),
  )
  restored.dispose()
  session.dispose()
})
const pin: Particle = { position: [0, 0, 0], velocity: [0, 0, 0], inverseMass: 0 }
const free: Particle = { position: [0, -1, 0], velocity: [0, 0, 0], inverseMass: 1 }
const A = { id: 'A', generation: 1 },
  B = { id: 'B', generation: 1 }
const initial = { point: free, grip: { anchor: 'seat', holder: A, revision: 7 } }
const request: Request = {
  scope,
  clock: 'sim',
  revision: '1',
  key: 'step',
  placement: 'left',
  views: 0,
  tick: 1,
  required: true,
}
function runner(views: number, cloth: boolean, visual: boolean) {
  return {
    initial,
    hz: 60,
    revision: 'walk@1',
    step: (before: typeof initial, tick: number, h: number) => {
      const markers = tick <= 120 ? time.crossings((tick - 1) / 60, tick / 60, [0.25, 0.75], 1) : []
      const events = markers.map((m) => ({ id: 'step' + tick, payload: m.marker === 0.25 ? 'L' : 'R' }))
      const points = cloth
        ? dynamics.step(
            [pin, before.point],
            [dynamics.force([0, 0, 0]), dynamics.force([1, -9.8, 0])],
            [{ i: 0, j: 1, rest: 1, compliance: 0 }],
            h,
            1,
            4,
          ).points
        : [pin, free]
      let grip = before.grip
      if (tick === 135 || tick === 165) {
        const recipient = tick === 135 ? B : A
        const r = interaction.commit(
          grip,
          interaction.reserve(grip, recipient, tick),
          [A, B],
          [A, B],
          tick,
        )
        for (const event of r.effects) events.push({ id: 'seat' + tick, payload: event.to.id })
        grip = r.grip
      }
      const requests = [
        { ...request, tick, views },
        { ...request, tick, views, required: false, placement: 'display' },
      ]
      const result = animation.batch(
        requests,
        () => tick,
        (at, r) => (r.required ? at : at + Number(visual)),
      )
      assert.equal(result.samples, 1)
      assert.equal(result.solves, 1 + Number(views > 0))
      return { state: { point: points[1], grip }, events }
    },
  }
}
test('E • 180 Execution ticks across views, cloth, optional correction, checkpoint and outbox', () => {
  for (const views of [0, 1, 2])
    for (const cloth of [true, false])
      for (const display of [false, true]) {
        const system = runner(views, cloth, display)
        const a = openMotion(system, scope)
        a.advance(16667, 1)
        if (cloth) {
          const v = [1 / 3600, -1 - 9.8 / 3600, 0],
            length = Math.hypot(...v)
          for (const [i, x] of a.read().state.point.position.entries())
            assert.ok(Math.abs(x - v[i] / length) < 1e-10)
        }
        a.advance(750000, 2)
        assert.equal(a.read().tick, 45)
        assert.deepEqual(
          a.read().pending.map((e) => e.id),
          ['step15', 'step45'],
        )
        a.acknowledge(['step15', 'step45'])
        const saved = JSON.parse(JSON.stringify(a.snapshot()))
        const b = openMotion(system, { ...scope, generation: 2 }, saved)
        for (const instance of [a, b]) {
          instance.advance(3000000, 3)
          const out = instance.read()
          assert.equal(out.tick, 180)
          assert.deepEqual(
            out.pending.map((e) => [e.id, e.payload]),
            [
              ['step75', 'L'],
              ['step105', 'R'],
              ['seat135', 'B'],
              ['seat165', 'A'],
            ],
          )
          assert.equal(out.state.grip.revision, 9)
        }
        assert.deepEqual(a.read(), b.read())
        assert.throws(() => openMotion(system, scope, saved))
        assert.throws(() =>
          openMotion({ ...system, revision: 'other' }, { ...scope, generation: 2 }, saved),
        )
        a.dispose()
        b.dispose()
      }
})
test('F • failed private candidate leaves the sibling session and committed output untouched', () => {
  const model = {
    initial: { x: 0 },
    revision: '1',
    hz: 60,
    step: (s: { x: number }) => ({ state: { x: s.x + 1 }, events: [{ id: 'evt' + s.x, payload: s.x }] }),
  }
  const a = openMotion(
    {
      ...model,
      step: (s, t) => {
        if (t === 2) {
          s.x = NaN
          throw Error('rejected')
        }
        return model.step(s)
      },
    },
    scope,
  )
  const b = openMotion(model, { ...scope, id: 'sibling' })
  a.advance(16667, 1)
  const before = a.read()
  assert.throws(() => a.advance(33333, 2))
  assert.deepEqual(a.read(), before)
  b.advance(33333, 1)
  assert.equal(b.read().state.x, 2)
  a.dispose()
  a.dispose()
  b.dispose()
  assert.throws(() => a.read())
})
test('P/R • shared walk, different slopes, required offscreen goals, stale generations and deltas', () => {
  const requests = [request, { ...request, placement: 'right' }]
  const batch = animation.batch(
    requests,
    () => ({ y: 0 }),
    (p, r) => (p.y += r.placement === 'left' ? 1 : 2),
  )
  assert.deepEqual(batch, { samples: 1, solves: 2, outputs: [1, 2] })
  assert.deepEqual(inspect.cost(requests), { samples: 1, solves: 2, requests: 2 })
  assert.equal(
    inspect.cost([...requests, { ...request, scope: { ...scope, generation: 2 } }]).samples,
    2,
  )
  assert.throws(() => animation.budget(requests, 1))
  const base = { generation: 1, revision: 'r', seq: 1, values: [1] },
    next = { ...base, seq: 2, values: [2] }
  const diff = stream.encodeDelta(base, next)
  assert.deepEqual(stream.reconcile(base, diff), next)
  assert.throws(() => stream.reconcile({ ...base, generation: 2 }, diff))
  assert.throws(() => stream.reconcile({ ...base, seq: 0 }, diff))
})
test('P • trace the recorded sockets without keeping the executable plan', () => {
  const doc = JSON.parse(readFileSync('docs/features/character-animation/reed.source.json', 'utf8'))
  const linked = compileAnimationSource({ ...doc, ...reedRecipe() }, garden)
  if (!linked.ok) assert.fail(linked.error.code)
  const record = JSON.parse(JSON.stringify(linked.value))
  assert.deepEqual(inspect.dependencies(record, 'sockets'), ['axis', 'bent', 'placed'])
  assert.deepEqual(inspect.provenance(record, 'stem').at(-1)?.path, ['program', 'compose', 4, 'options'])
})
