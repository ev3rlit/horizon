// CPU evidence for E/F. The mock owner records a footstep window, not a renderer or a motion system.
import assert from 'node:assert/strict'
import test from 'node:test'
import { compileTrack, track, keyframe } from '../../../packages/engine/src/animation/index.ts'
import { frequency, seconds } from '../../../packages/engine/src/composition/index.ts'
import {
  compileExecution,
  type Bindings,
  type Dispatch,
  type Stamp,
} from '../../../packages/engine/src/execution/index.ts'
import {
  space,
  point,
  block,
  controller,
  compileController,
  slide,
} from '../../../packages/engine/src/physics/index.ts'
import { ok, issue } from '../../../packages/engine/src/result.ts'
import { quantity } from '../../../packages/engine/src/units/index.ts'
import { problem, value } from '../../../tests/support/operation.ts'

const scope = { id: 'rider', generation: 1 }
const producer = { id: 'production', generation: 1 }
const clock = 'sim'
const inputs = { body: 'position', bike: 'position', wind: 'speed', steps: 'contact' }
const entries = Object.entries({ wind: inputs.wind, steps: inputs.steps })
const compile = (external: boolean) => {
  const ports = external ? Object.entries(inputs) : entries
  const producerRef = (port: string) => (external ? { port } : { child: 'world', port })
  return compileExecution(
    {
      version: 1,
      maps: {},
      sources: Object.fromEntries(ports.map(([k, contract]) => [k, { clock, contract }])),
      root: {
        kind: 'group',
        id: 'root',
        pause: 'inherit',
        inputs: Object.fromEntries(ports.map(([port]) => [port, { port }])),
        outputs: {},
        children: [
          { kind: 'unit', id: 'world', work: 'world', when: frequency(2), clock, reads: {} },
          {
            kind: 'unit',
            id: 'motion',
            work: 'motion',
            when: frequency(2),
            clock,
            reads: {
              body: { mode: 'same', from: producerRef('body') },
              bike: { mode: 'same', from: producerRef('bike') },
              wind: { mode: 'hold', from: { port: 'wind' } },
              steps: { mode: 'windowOf', from: { port: 'steps' } },
            },
          },
        ],
      },
    },
    {
      contracts: { position: 'value', speed: 'value', contact: 'event' },
      work: {
        world: {
          inputs: {},
          outputs: { body: 'position', bike: 'position' },
          executor: 'cpu',
          writes: [],
          effects: [],
        },
        motion: { inputs, outputs: {}, executor: 'cpu', writes: ['pose'], effects: [] },
      },
    },
  )
}
const plan = value(compile(false))
function sample({ ticket, work }: Dispatch) {
  const out = (port: string, revision: number) => ({
    scope: ticket.scope,
    clock,
    at: ticket.at,
    source: [...ticket.path, port],
    revision,
  })
  return {
    status: 'ready' as const,
    outputs: work === 'world' ? [out('body', ticket.run + 2), out('bike', ticket.run + 6)] : [],
  }
}
const stamp = (port: keyof typeof inputs, at: number, revision: number): Stamp => ({
  scope: producer,
  source: [port],
  clock,
  at,
  revision,
})
const q = {
  scope,
  clock,
  seq: 1,
  cuts: {},
  through: 500000,
  inputs: [stamp('wind', 100000, 1), stamp('steps', 250000, 1)],
}
const bindings: Bindings = {
  scope,
  sources: Object.fromEntries(entries.map(([port]) => [port, { source: [port], scope: producer }])),
  initial: {},
  authorize: () => ok({ pose: 'pose' }),
  prepare: sample,
  commit: () => ({ status: 'committed', warnings: [] }),
  discard: () => {},
}

test('E1 | same, hold, windowOf, retry, replay and scheduler snapshot', () => {
  const staged: Dispatch[] = []
  const published: Dispatch[] = []
  let discarded = 0
  const s = value(
    plan.open({
      ...bindings,
      prepare(job) {
        if (job.work === 'motion') staged.push(job)
        return sample(job)
      },
      commit([, job]) {
        assert.ok(job)
        if (job.ticket.attempt === 1)
          return { status: 'failed', retry: true, error: issue('fixture.busy') }
        published.push(job)
        return { status: 'committed', warnings: [] }
      },
      discard() {
        discarded++
      },
    }),
  )
  const failed = value(s.advance(q)).notices[0]
  assert.equal(failed.receipt.status, 'failed')
  assert.equal(discarded, 1)
  assert.equal(published.length, 0)
  const retried = value(s.advance(q)).notices[0]
  assert.equal(retried.receipt.status, 'committed')
  assert.deepEqual(staged[1].reads, staged[0].reads)
  assert.equal(staged[1].ticket.attempt, 2)
  assert.deepEqual(published[0].reads, {
    wind: q.inputs[0],
    steps: [q.inputs[1]],
    body: { scope, clock, at: 500000, source: ['root', 'world', 'body'], revision: 3 },
    bike: { scope, clock, at: 500000, source: ['root', 'world', 'bike'], revision: 7 },
  })
  assert.equal(value(s.advance(q)).notices.length, 0)
  assert.equal(published.length, 1)
  const snapshot = JSON.parse(JSON.stringify(value(s.snapshot())))
  const next = { ...scope, generation: 2 }
  const restored = value(plan.open({ ...bindings, scope: next }, snapshot))
  const request = {
    ...q,
    scope: next,
    seq: 2,
    through: 1000000,
    inputs: [],
  }
  const [, job] = value(restored.advance(request)).notices[0].turn
  assert.ok(job)
  assert.deepEqual(job.reads.wind, q.inputs[0])
  assert.deepEqual(job.reads.steps, [])
  s.dispose()
  restored.dispose()
})
test('E2 | missing same-time input vs. waiting for a first held value', () => {
  const direct = problem(compile(true))
  assert.equal(direct.code, 'execution.cadence')
  assert.equal(direct.path.at(-1), 'body')
  const s = value(
    plan.open({
      ...bindings,
      prepare(job) {
        const r = sample(job)
        return { ...r, outputs: r.outputs.slice(0, 1) }
      },
    }),
  )
  const missing = value(s.advance(q)).notices[0]
  assert.equal(missing.receipt.status, 'failed')
  assert.equal(missing.receipt.error.code, 'execution.missing')
  assert.equal(missing.receipt.error.path.at(-1), 'bike')
  assert.deepEqual(missing.outputs, [])
  const other = value(plan.open(bindings))
  const r = value(other.advance({ ...q, inputs: q.inputs.slice(1) }))
  assert.equal(r.notices.length, 0)
  assert.equal(r.waiting[0].reason, 'input')
  s.dispose()
  other.dispose()
})
test('F1 | stale completion cannot commit to a separate owner', () => {
  const commits: number[] = []
  const open = (generation: number) =>
    value(
      plan.open({
        ...bindings,
        scope: { ...scope, generation },
        prepare: (job) => (job.work === 'motion' ? { status: 'pending' } : sample(job)),
        commit([job]) {
          commits.push(job.ticket.scope.generation)
          return { status: 'committed', warnings: [] }
        },
      }),
    )
  const a = open(1),
    b = open(2)
  const [old] = value(a.advance(q)).pending
  const [current] = value(b.advance({ ...q, scope: { ...scope, generation: 2 } })).pending
  const result = { status: 'ready', outputs: [] } as const
  assert.equal(problem(b.complete({ ticket: old, result })).code, 'execution.staleCompletion')
  assert.deepEqual(commits, [])
  value(b.complete({ ticket: current, result }))
  assert.deepEqual(commits, [2])
  a.dispose()
  b.dispose()
})
test('E3 | clip displacement requested once, 1 m against a wall with radius 0.4 m', () => {
  const frame = space('Road', 'm')
  const p = (x: number, z = 0) => point(frame, x, z)
  const m = (x: number) => quantity('m', x)
  const x = compileTrack(track('m', keyframe(seconds(0), m(0)), keyframe(seconds(1), m(1))))
  const request = value(x.read(1)).value - value(x.read(0)).value
  const motor = compileController(
    controller('Rider', frame, m(0.4), slide(), block('wall', p(1, -2), p(2, 2))),
  )
  const actual = value(motor.move(p(0), p(request)))
  assert.equal(request, 1)
  assert.equal(actual.state, 'blocked')
  assert.ok(Math.abs(actual.position.x - 0.6) < 1e-12)
  assert.equal(actual.position.z, 0)
})
