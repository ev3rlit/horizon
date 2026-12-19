import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute, type SessionEvent } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { root, processRun } from './process.js'
import { pin, project } from './sessions.js'

const scout = ['watch', 'entity', 'Scout', '--session', 'summit']
const all = ['watch', 'entities', '--session', 'summit']
const changes = ['changes', '--session', 'summit', '--stdin']
const filter = ['--filter', 'entity.*']
type Row = { event: string; data: { entity?: string; target?: string } }
test('entity subscriptions share the journal cursor, select exact IDs and resume a filtered page', async (t) => {
  const { call, dir, flags, create, content } = await project(t)
  const first = call(create).value
  call(['step', 'session', 'summit', '--at', '5.5s', ...pin(first.revision)])
  const before = await content()
  const report = call([...scout, '--request-id', 'scout-events'])
  assert.deepEqual(call(all).value, report.value)
  const registry = createRegistry()
  const { command } = parseArgv([...scout, ...flags], registry, 'scout-events')
  const direct = await execute(command, localEnvironment(dir), registry)
  assert.deepEqual(direct, report)
  const full = call(['watch', 'events', '--session', 'summit']).value
  assert.equal(report.value.cursor, full.cursor)
  assert.deepEqual(
    report.value.events,
    full.events.filter(({ data }: Row) => data.entity === 'Scout' || data.target?.startsWith('Scout.')),
  )
  assert.equal(report.value.events.find((e: Row) => e.event === 'output.cold').data.value, 3.2)
  assert.ok(report.value.events.some((e: Row) => e.event === 'effect.apply'))
  const one = call([...scout, '--limit', '1']).value
  const more = call([...scout, '--after', String(one.cursor)]).value
  assert.deepEqual([...one.events, ...more.events], report.value.events)
  const none = call(['watch', 'entity', 'Sc', '--session', 'summit']).value
  assert.equal(none.cursor, full.cursor)
  assert.deepEqual(none.events, [])
  const pipe = processRun([...scout, ...flags, '--filter', 'output.*', '--format', 'ndjson'])
  assert.equal(pipe.status, 0, pipe.stderr)
  assert.equal(pipe.stderr, '')
  assert.deepEqual(
    JSON.parse(pipe.stdout),
    report.value.events.find((e: Row) => e.event === 'output.cold'),
  )
  assert.equal(await content(), before)
})

test('only committed structure edits are visible, including former IDs, with no transient declarations', async (t) => {
  const { call, create, content } = await project(t)
  const start = call(create).value
  const batch = await readFile(root + 'packages/cli/examples/party.changes.yaml', 'utf8')
  const before = await content()
  const plan = call(['plan', ...changes], 0, batch).value
  assert.equal(plan.applied, false)
  assert.equal(await content(), before)
  assert.deepEqual(call([...all, ...filter]).value.events, [])
  const apply = ['apply', ...changes, ...pin(start.revision)]
  const applied = call(apply, 0, batch).value
  assert.deepEqual(applied, { ...plan, applied: true })
  const snapshot = await content()
  const stale = call(apply, 1, batch)
  assert.equal(stale.error.code, 'revision.conflict')
  const bad = call(['apply', ...changes, ...pin(applied.revision)], 1, batch)
  assert.equal(bad.error.code, 'ecs.duplicate')
  assert.equal(bad.locations[0].file, '-')
  assert.deepEqual(bad.locations[0].source, [0, 'entity'])
  assert.equal(await content(), snapshot)
  const first = call([...all, ...filter]).value
  assert.deepEqual(
    first.events.map((e: Row) => [e.event, e.data.entity]),
    [
      ['entity.spawn', 'Guide'],
      ['entity.connect', 'Scout'],
    ],
  )
  assert.equal(first.events[1].data.relation, 'follows')
  assert.equal(first.events[1].data.to, 'Guide')
  assert.equal(first.events[1].generation, applied.generation)
  assert.equal(first.events[0].data.components, undefined)
  const update = JSON.stringify([
    { kind: 'attach', id: 'Guide', component: { kind: 'component', id: 'food', initial: 4 } },
    { kind: 'detach', id: 'Guide', component: 'food' },
    { kind: 'disconnect', id: 'Scout', relation: 'follows' },
    { kind: 'despawn', id: 'Guide' },
  ])
  const second = call(['apply', ...changes, ...pin(applied.revision)], 0, update).value
  const history = call(['watch', 'entity', 'Guide', '--session', 'summit', ...filter]).value
  assert.equal(history.cursor, second.latest)
  assert.deepEqual(
    history.events.map((e: Row) => e.event),
    ['entity.spawn', 'entity.attach', 'entity.detach', 'entity.despawn'],
  )
  assert.equal(history.events[1].data.component, 'food')
  assert.deepEqual(
    call([...scout, ...filter, '--after', String(first.cursor)]).value.events.map((e: Row) => e.event),
    ['entity.disconnect'],
  )
})

test('a pending ID subscription receives a future spawn, unsubscribes and keeps its original sequence', async (t) => {
  const { call, create, flags, dir } = await project(t)
  const start = call(create).value
  const registry = createRegistry()
  const batch = await readFile(root + 'packages/cli/examples/party.changes.yaml', 'utf8')
  const args = [
    'watch',
    'entity',
    'Guide',
    '--session',
    'summit',
    '--follow',
    '--limit',
    '1',
    '--after',
    String(start.latest),
  ]
  const { command } = parseArgv([...args, ...flags], registry, 'watch-guide')
  const events: SessionEvent[] = []
  const host = localEnvironment(dir, {
    onEvent: (e) => {
      events.push(e)
    },
    timeoutMs: 7000,
  })
  let closed = 0
  const actual = await execute(
    command,
    {
      ...host,
      subscribeFile(file) {
        const real = host.subscribeFile!(file)
        const editing = Promise.resolve(real)
        let applied = false
        return {
          async next() {
            if (!applied) {
              applied = true
              call(['apply', ...changes, ...pin(start.revision)], 0, batch)
            }
            await (await editing).next()
          },
          async close() {
            closed++
            await (await editing).close()
          },
        }
      },
    },
    registry,
  )
  assert.ok(actual.ok, JSON.stringify(actual))
  assert.equal(closed, 1)
  assert.equal(events.length, 1)
  assert.equal(events[0].event, 'entity.spawn')
  assert.equal(events[0].data.entity, 'Guide')
  assert.equal(events[0].sequence, start.latest + 1)
  assert.deepEqual((actual.value as { events: SessionEvent[] }).events, events)
})
