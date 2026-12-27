// Only the frozen joint 02 input is used here. The reference rows live outside the producer.
import assert from 'node:assert/strict'
import { z } from 'zod'
import { frequency } from '../../packages/engine/src/composition/index'
import {
  compileExecution,
  type Stamp,
  type Selection,
  type Scope,
} from '../../packages/engine/src/execution/index'
import { axis, lattice, space, compileField, scalarField } from '../../packages/engine/src/field/index'
import {
  createExecutionScheduler,
  openExecutionWorld,
  restoreExecutionScheduler,
  type SavedExecutionScheduler,
  type SavedExecutionWorld,
  type WorldCommit,
} from '../../packages/engine/src/worlds/index'
import type { Result } from '../../packages/engine/src/result'
import input from '../../docs/features/execution/v2/integration-input.json' with { type: 'json' }
export { input }

export function take<T>(result: Result<T>) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}

const { ground, clock, rates, originUs } = input
export const due = (tick: number) => Math.round((tick * 1e6) / rates[0])
export const ford = space(ground.space, 'm')
const size = ground.rowMm.length
const grid = axis(0, (size - 1) * ground.step, size)
export const heights = compileField(
  scalarField(
    lattice(ford, grid, grid),
    'm',
    Array(ground.rows)
      .fill(ground.rowMm)
      .flat()
      .map((h) => h / 1000),
    { edge: 'clamp' },
  ),
)
export function point(x: number, z: number, inside = ground.inside) {
  const h = take(heights.read({ space: ford, x: x / 1000, z: z / 1000 })).value * 1000
  const d = inside < 0.5 ? null : Math.max(0, Math.round(ground.levelMm - h))
  return { height: h, depth: d, deep: d !== null && d > input.deepAboveMm }
}
const wheel = z.tuple([z.string(), z.int(), z.int(), z.int(), z.int().nullable(), z.boolean()])
function wheels(x: number) {
  return Object.entries(input.wheelsMm).map(([id, [dx, dz]]) => {
    const z = input.startMm[1] + dz
    const p = point(x + dx, z)
    return wheel.parse([id, x + dx, z, Math.round(p.height), p.depth, p.deep])
  })
}
const event = z.tuple([z.int(), z.enum(['enter', 'leave', 'collected', 'returned']), z.string()])
const schema = z.strictObject({
  ground: z.tuple([z.int(), z.int(), z.int()]),
  wheels: z.array(wheel).length(4),
  before: z.int(),
  weather: z.tuple([z.int(), z.number(), z.number()]),
  consumed: z.array(z.int()),
  events: z.array(event),
  pending: z.array(z.int()),
  collected: z.boolean(),
  returned: z.boolean(),
})
export type State = z.infer<typeof schema>
export type Commit = WorldCommit<State>
function weather(at: number): State['weather'] {
  const [, rev, wet, wind] = input.weather.findLast(([us]) => us <= at)!
  return [rev, wet, wind]
}
const initial: State = {
  ground: [ground.revision, ground.levelRevision, ground.maskRevision],
  wheels: wheels(input.startMm[0]),
  before: weather(0)[0],
  weather: weather(0),
  consumed: [],
  events: [],
  pending: [],
  collected: false,
  returned: false,
}
const names = ['drive', 'sample', 'home']
const windowOf = (port: string, child?: string) => ({
  mode: 'windowOf' as const,
  from: child ? { port, child } : { port },
})
const plan = take(
  compileExecution(
    {
      version: 1,
      maps: {},
      sources: Object.fromEntries(names.map((n) => [n, { clock, contract: 'event' }])),
      root: {
        kind: 'group',
        id: 'ford',
        pause: 'inherit',
        inputs: Object.fromEntries(names.map((n) => [n, { port: n }])),
        outputs: {},
        children: [
          {
            kind: 'unit',
            id: 'wheel',
            clock,
            work: 'move',
            when: frequency(rates[0]),
            reads: {
              drive: windowOf('drive'),
              wet: { mode: 'before', from: { child: 'weather', port: 'wet' }, initial: 'dry' },
            },
          },
          {
            kind: 'unit',
            id: 'rules',
            clock,
            work: 'resolve',
            when: frequency(rates[1]),
            reads: {
              pose: { mode: 'same', from: { child: 'wheel', port: 'pose' } },
              contact: windowOf('contact', 'wheel'),
              sample: windowOf('sample'),
              home: windowOf('home'),
            },
          },
          {
            kind: 'unit',
            id: 'weather',
            clock,
            work: 'rain',
            when: frequency(rates[2]),
            reads: { state: { mode: 'same', from: { child: 'rules', port: 'state' } } },
          },
        ],
      },
    },
    {
      contracts: { value: 'value', event: 'event' },
      work: {
        move: {
          executor: 'cpu',
          inputs: { drive: 'event', wet: 'value' },
          outputs: { pose: 'value', contact: 'event' },
          writes: ['pose'],
          effects: [],
        },
        resolve: {
          executor: 'cpu',
          inputs: { pose: 'value', contact: 'event', sample: 'event', home: 'event' },
          outputs: { state: 'value', collected: 'event', returned: 'event' },
          writes: ['rules'],
          effects: [],
        },
        rain: {
          executor: 'cpu',
          inputs: { state: 'value' },
          outputs: { wet: 'value' },
          writes: ['weather'],
          effects: [],
        },
      },
    },
  ),
)
const schemas = {
  drive: z.strictObject({ steer: z.number(), throttle: z.number(), brake: z.boolean() }),
  sample: z.strictObject({ station: z.string() }),
  home: z.strictObject({ marker: z.string() }),
}
type Body = z.infer<(typeof schemas)[keyof typeof schemas]>
type Command = { rawId: number; rawUs: number; stamp: Stamp; body: Body }
export function command(index: number, scope: Scope, us?: number): Command {
  const [, raw, source, revision, body] = input.offers[index] as [
    number,
    number,
    keyof typeof schemas,
    number,
    Body,
  ]
  const rawUs = us === undefined ? raw : us + originUs
  return {
    rawId: index + 1,
    rawUs,
    stamp: { scope, source: [source], clock, revision, at: rawUs - originUs },
    body: schemas[source].parse(body),
  }
}
function key(s: Stamp) {
  return JSON.stringify([s.scope.id, s.scope.generation, s.clock, s.source, s.revision])
}
function stamps(s: Selection): readonly Stamp[] {
  assert.ok(Array.isArray(s))
  return s
}
function open(scope: Scope, bodies: Map<string, Command>, saved?: SavedExecutionWorld) {
  const lookup = (stamp: Stamp) => {
    const c = bodies.get(key(stamp))
    assert.ok(c)
    assert.deepEqual(c.stamp, stamp)
    return c
  }
  return take(
    openExecutionWorld<State>(
      plan,
      {
        scope,
        schema,
        state: initial,
        sources: Object.fromEntries(names.map((n) => [n, { scope, source: [n] }])),
        initial: { dry: { scope, clock, source: ['dry'], at: 0, revision: 0 } },
        work: {
          move(s, { ticket, reads }) {
            const before = weather('clock' in reads.wet ? reads.wet.at : 0)[0]
            assert.equal(before, s.weather[0])
            const drives = stamps(reads.drive).map(lookup)
            let x = s.wheels[0][1]
            for (const { body } of drives) {
              const { steer, throttle, brake } = schemas.drive.parse(body)
              if (!brake) x += input.stepMm * steer * throttle
            }
            const pose = wheels(x)
            const events: State['events'] = []
            for (const [i, [id, , , , depth]] of pose.entries()) {
              const now = (depth ?? 0) > 0
              if (now !== (s.wheels[i][4] ?? 0) > 0)
                events.push([ticket.run, now ? 'enter' : 'leave', id])
            }
            return {
              state: {
                ...s,
                wheels: pose,
                before,
                consumed: drives.map((c) => c.rawId),
                events,
                pending: s.pending.concat(events.map((e) => e[0])),
              },
              outputs: ['pose', ...events.map(() => 'contact')],
            }
          },
          resolve(s, { ticket, reads }) {
            const contacts = stamps(reads.contact)
            assert.deepEqual(
              contacts.map((e) => e.at),
              s.pending.map(due),
            )
            const samples = stamps(reads.sample).map(lookup),
              home = stamps(reads.home).map(lookup)
            const events = s.events.slice(),
              outputs = ['state']
            if (samples.length && !s.collected) {
              events.push([ticket.run * 2, 'collected', schemas.sample.parse(samples[0].body).station])
              outputs.push('collected')
            }
            if (home.length && !s.returned) {
              events.push([ticket.run * 2, 'returned', schemas.home.parse(home[0].body).marker])
              outputs.push('returned')
            }
            return {
              state: {
                ...s,
                events,
                pending: [],
                collected: s.collected || samples.length > 0,
                returned: s.returned || home.length > 0,
                consumed: s.consumed.concat(samples.concat(home).map((c) => c.rawId)),
              },
              outputs,
            }
          },
          rain(s, { ticket }) {
            return { state: { ...s, weather: weather(ticket.at) }, outputs: ['wet'] }
          },
        },
      },
      saved,
    ),
  )
}
export function project(c: Commit) {
  const { scope, tick, at, state, outputs, stopped } = c
  return {
    scope,
    tick,
    at,
    revision: outputs.at(-1)?.revision ?? 0,
    ...state,
    work: outputs
      .map((s) => s.source.at(-1))
      .filter((p) => p === 'pose' || p === 'state' || p === 'wet'),
    stopped,
  }
}
export type Row = ReturnType<typeof project>
export type Effect = {
  tick: number
  at: number
  source: Stamp
  event: State['events'][number]
  location: number[] | null
}
export function effects(c: Commit): Effect[] {
  const events = c.outputs.filter((s) => !['pose', 'state', 'wet'].includes(s.source.at(-1)!))
  return events.map((source, i) => {
    const e = c.state.events[i],
      wheel = c.state.wheels.find((w) => w[0] === e[2])
    return {
      tick: c.tick,
      at: c.at,
      source,
      event: e,
      location: wheel ? [wheel[1] / 1000, ground.levelMm / 1000, wheel[2] / 1000] : null,
    }
  })
}
type Save = { scheduler: SavedExecutionScheduler; commands: Command[]; unread: Effect[] }
export function runFord(saved?: Save, trusted?: Save, source: 'virtual' | 'realtime' = 'virtual') {
  if (saved) assert.deepEqual(saved, trusted)
  const old = saved?.scheduler.entries[0].world
  const scope = old
    ? { id: old.execution.scope.id, generation: old.execution.scope.generation + 1 }
    : input.scope
  const bodies = new Map<string, Command>()
  for (const cmd of saved?.commands ?? []) {
    const stamp = { ...cmd.stamp, scope }
    bodies.set(key(stamp), { ...cmd, stamp })
  }
  const world = open(scope, bodies, old)
  const entries = [{ world, clock, bounded: true, time: { source } }]
  const scheduler = take(
    saved
      ? restoreExecutionScheduler(entries, saved.scheduler, trusted!.scheduler)
      : createExecutionScheduler(entries),
  )
  const tape: Commit[] = [world.read()]
  const unread = structuredClone(saved?.unread ?? [])
  const history: unknown[] = []
  const requests: unknown[] = []
  let ready: (() => boolean) | undefined
  const release = world.subscribe((c) => {
    tape.push(c)
    unread.push(...effects(c))
  })
  function enqueue(c: Command) {
    const old = bodies.get(key(c.stamp))
    if (old) {
      assert.deepEqual(old.body, c.body, 'conflicting command body')
      assert.deepEqual(old.stamp, c.stamp)
    }
    const [status] = take(scheduler.enqueue(scope, [c.stamp]))
    if (status === 'accepted') bodies.set(key(c.stamp), structuredClone(c))
    history.push({ ...c, status })
    return status
  }
  const offer = (seq: number, sampleUs?: number) =>
    input.offers.flatMap(([frame, , name], i) => {
      if (frame !== seq) return []
      const c = command(i, scope, name === 'sample' ? sampleUs : undefined)
      if (source === 'realtime') {
        const last = take(scheduler.inspect(scope.id)).elapsed
        const at = take(scheduler.project(scope.id, (c.rawUs - originUs - last) / 1e6))
        assert.equal(at, c.stamp.at)
        return [enqueue({ ...c, stamp: { ...c.stamp, at } })]
      }
      return [enqueue(c)]
    })
  function advance(us: number, maxSteps?: number) {
    const report = take(scheduler.advance(us / 1e6, source, maxSteps === undefined ? {} : { maxSteps }))
    assert.deepEqual(report.failures, [])
    requests.push({ us, maxSteps, ...report })
    for (const n of report.notices) {
      assert.equal(n.receipt.status, 'committed')
      if (n.receipt.status === 'committed') assert.deepEqual(n.receipt.warnings, [])
    }
    return report.notices.length
  }
  function step(seq: number, cap?: number) {
    const [tick] = input.frames[seq]
    offer(seq)
    advance(due(tick) - due(input.frames[seq - 1][0]), cap)
  }
  return {
    scope,
    world,
    scheduler,
    history,
    requests,
    tape,
    unread,
    enqueue,
    offer,
    step,
    advance,
    attach(canSave: () => boolean) {
      assert.ok(!ready)
      ready = canSave
      return () => {
        ready = undefined
      }
    },
    consume(events: Effect[]) {
      assert.deepEqual(unread.slice(0, events.length), events)
      unread.splice(0, events.length)
    },
    save(): Save {
      assert.ok(!ready || ready(), 'unresolved frame')
      return structuredClone({
        scheduler: take(scheduler.snapshot()),
        commands: [...bodies.values()],
        unread,
      })
    },
    close() {
      release()
      world.dispose()
    },
  }
}
