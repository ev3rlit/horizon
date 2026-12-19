import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import {
  after,
  component,
  emit,
  entity,
  event,
  increment,
  ref,
  seconds,
  when,
} from '../../../src/engine/composition/index.js'
import {
  inspectRoom,
  network,
  projectRoom,
  replicate,
  roomSchema,
  type QueuedOutput,
  serverOnly,
} from '../../../src/engine/network/index.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun } from './process.js'
import { pin, project } from './sessions.js'

const transit = network(
  entity(
    'Car',
    component('stops', 0),
    when(
      event('go'),
      emit('depart'),
      emit('bell'),
      after(seconds(2), increment('stops', 1), emit('arrive')),
    ),
  ),
  replicate(ref('Car', 'stops'), serverOnly()),
)
const create = ['create', 'room', 'ferry', '-f', 'car.json', '--replay', 'depart.json']
const inspect = ['inspect', 'room', 'ferry']
const step = ['step', 'room', 'ferry', '--at', '2s']
const outbox = ['get', 'outbox', 'ferry']
const ack = ['acknowledge', 'outbox', 'ferry', '--through', '1']
async function fixture(t: TestContext) {
  const base = await project(t)
  await writeFile(join(base.dir, 'car.json'), JSON.stringify(transit))
  await writeFile(join(base.dir, 'depart.json'), JSON.stringify([{ at: 0, entity: 'Car', event: 'go' }]))
  const file = join(base.dir, '.everlight.room.ferry.json')
  const bytes = () => readFile(file, 'utf8')
  return { ...base, file, bytes }
}

test('a room file preserves the original queue and projects a detached future without publishing', async (t) => {
  const { call, dir, bytes } = await fixture(t)
  const before = await readdir(dir)
  assert.deepEqual(call(['get', 'rooms']).value, { rooms: [] })
  assert.equal(call([...create, '--read-only'], 1).error.code, 'permission.denied')
  const preview = call([...create, '--read-only', '--dry-run']).value
  assert.equal(preview.applied, false)
  assert.deepEqual(await readdir(dir), before)
  const initial = call(create).value
  assert.deepEqual(initial, { ...preview, applied: true })
  assert.match(initial.revision, /^sha256:/)
  assert.deepEqual(initial.room, { slot: 'ferry', revision: 1, peers: 0, receipts: 0, pending: 2 })
  const text = await bytes()
  const archive = roomSchema.parse(JSON.parse(text))
  assert.equal(call(create, 1).error.code, 'revision.conflict')
  assert.deepEqual(call(['get', 'rooms']).value, { rooms: ['ferry'] })
  const future = inspectRoom(archive, 2)
  assert.ok(future.ok)
  assert.equal(future.value.outputs, 1)
  assert.equal(future.value.room.pending, 2)
  const args = [...inspect, '--at', '2s', '--read-only']
  assert.deepEqual(call(args).value, { ...future.value, revision: initial.revision })
  assert.deepEqual(cli(['inspect', 'room', '--stdin', '--at', '2s'], 0, text).value, future.value)
  assert.deepEqual(cli(['preview', 'source', '--stdin', '--at', '2s'], 0, text).value, {
    kind: 'room',
    ...future.value,
  })
  const view = projectRoom(archive, 'Ada', 2)
  assert.ok(view.ok)
  const peer = call([...args, '--peer', 'Ada']).value
  assert.deepEqual(peer, view.value)
  assert.doesNotMatch(JSON.stringify(peer), /depart|arrive|bell|outbox|history|pending|sha256:/)
  assert.equal(call([...inspect, '--stdin'], 1, text).error.code, 'input.conflict')
  assert.deepEqual(cli(['validate', 'room', '--stdin'], 0, text).value, {
    valid: true,
    room: initial.room,
  })
  const pass = processRun(['validate', 'room', '--stdin', '--pass-through'], text)
  assert.equal(pass.status, 0, pass.stderr)
  assert.deepEqual(JSON.parse(pass.stdout), archive)
  assert.deepEqual(cli(['get', 'schema', 'room']).value, roomSchema.toJSONSchema({ io: 'input' }))
  assert.equal(await bytes(), text)
})

test('step and acknowledgment publish one guarded document and acknowledge whole output batches', async (t) => {
  const { call, bytes } = await fixture(t)
  const start = call(create).value
  const before = await bytes()
  assert.equal(call(step, 1).error.code, 'revision.required')
  assert.equal(call([...step, ...pin('stale')], 1).error.code, 'revision.conflict')
  const preview = call([...step, '--dry-run', '--read-only']).value
  assert.equal(preview.applied, false)
  assert.equal(await bytes(), before)
  const next = call([...step, ...pin(start.revision)]).value
  assert.deepEqual(next, { ...preview, applied: true })
  assert.equal(next.room.revision, 3)
  assert.equal(next.time, 2)
  const pending = call(outbox).value
  assert.deepEqual(
    pending.outputs.map((x: QueuedOutput) => [x.revision, x.index, x.output.name]),
    [
      [1, 0, 'depart'],
      [1, 1, 'bell'],
      [3, 0, 'arrive'],
    ],
  )
  assert.equal(pending.revision, next.revision)
  const advanced = await bytes()
  assert.equal(call([...ack, ...pin(start.revision)], 1).error.code, 'revision.conflict')
  assert.equal(call([...ack.slice(0, -1), '4', ...pin(next.revision)], 1).error.code, 'network.ack')
  assert.equal(
    call(['step', 'room', 'ferry', '--at', '1s', ...pin(next.revision)], 1).error.code,
    'runtime.time',
  )
  assert.equal(call([...ack, '--dry-run', '--read-only']).value.room.pending, 1)
  assert.equal(await bytes(), advanced)
  const confirmed = call([...ack, ...pin(next.revision)]).value
  assert.equal(confirmed.room.pending, 1)
  assert.deepEqual(call(outbox).value.outputs, pending.outputs.slice(2))
  const after = await bytes()
  const noop = call([...ack, ...pin(confirmed.revision)]).value
  assert.equal(noop.applied, false)
  assert.equal(noop.revision, confirmed.revision)
  assert.equal(await bytes(), after)
  const done = call([...ack.slice(0, -1), '3', ...pin(confirmed.revision)]).value
  assert.equal(done.room.pending, 0)
  assert.equal(call(inspect).value.room.pending, 0)
  assert.deepEqual(call(outbox).value.outputs, [])
})

test('invalid room identity or output history and a race at commit preserve the newer bytes', async (t) => {
  const { call, dir, file, flags, bytes } = await fixture(t)
  const initial = call(create).value
  const original = await bytes()
  const env = localEnvironment(dir)
  const registry = createRegistry()
  const { command } = parseArgv([...step, ...pin(initial.revision), ...flags], registry, 'race')
  let writes = 0
  const response = await execute(
    command,
    {
      ...env,
      documents: {
        ...env.documents!,
        async commit(...args) {
          writes++
          await writeFile(file, original + '\n')
          await env.documents!.commit(...args)
        },
      },
    },
    registry,
  )
  assert.ok(!response.ok)
  assert.equal(response.error.code, 'revision.conflict')
  assert.equal(writes, 1)
  assert.equal(await bytes(), original + '\n')
  const bad = JSON.parse(original)
  bad.slot = 'other'
  await writeFile(file, JSON.stringify(bad))
  assert.equal(call(inspect, 1).error.code, 'room.identity')
  bad.slot = 'ferry'
  bad.outbox[1].index = 0
  const text = JSON.stringify(bad, null, 2)
  await writeFile(file, text)
  for (const args of [inspect, outbox, [...step, '--dry-run']]) {
    const error = call(args, 1)
    assert.equal(error.error.code, 'network.invalidRoom')
    assert.deepEqual(error.error.path, ['outbox', 1, 'index'])
    assert.ok(error.locations?.length)
  }
  assert.equal(await bytes(), text)
})
