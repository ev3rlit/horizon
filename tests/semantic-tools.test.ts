import assert from 'node:assert/strict'
import test from 'node:test'
import * as input from 'everlight-engine/input'
import * as device from 'everlight-engine/device'
import * as pattern from 'everlight-engine/pattern'
import { parseArgv } from '../packages/cli/src/argv.js'
import { createRegistry, execute, inputResources, type Environment } from '../packages/cli/src/index.js'
import { readOnlyPermissions } from '../packages/cli/src/service.js'
import { InputDesk, openExample } from '../packages/editor/src/model/semantic-input.js'
import type { Result } from 'everlight-engine/result'
import type { InputResponse } from 'everlight-engine/gameplay'
import { stringify } from 'yaml'

function checked<T>(value: Result<T>) {
  assert.ok(value.ok, JSON.stringify(value.ok ? {} : value.error))
  return value.value
}
function fixture(
  authorizeReplay?: (request: input.Permission) => boolean,
  responses?: () => readonly InputResponse[],
) {
  const session = openExample()
  const editor = new InputDesk(session)
  const files: Record<string, string> = {}
  const host: Environment = {
    project: '.',
    permissions: ['read', 'execute', 'filesystem', 'control', 'preview', 'edit'],
    read: async (path) => files[path]!,
  }
  const registry = createRegistry(
    ...inputResources(({ session: id }) =>
      id === 'local' ? { session, generation: 1, authorizeReplay, responses } : undefined,
    ),
  )
  let seq = 0
  async function call(args: string[], live = true, readOnly = false) {
    const argv = live ? [...args, '--session', 'local', '--generation', '1'] : args
    const { command } = parseArgv(argv, registry, 'cmd' + ++seq)
    return execute(
      command,
      { ...host, permissions: readOnly ? readOnlyPermissions(host) : host.permissions },
      registry,
    )
  }
  return { session, editor, files, call }
}
test('I13 · typed channels, YAML, JSON, editor and CLI share the declaration and diagnostic path', async () => {
  const { session, editor, files, call } = fixture()
  const jump = input.action('Jump', { type: 'boolean', aggregate: 'any' })
  const channel = checked(device.source(device.catalog, 'keyboard', 'KeyW'))
  assert.equal(channel, device.keyboard(device.Key.W))
  const document = input.define({
    actions: [jump],
    contexts: [
      input.context('Common', {
        mappings: [input.bind('forward', device.keyboard('KeyW'), jump, pattern.pressed())],
      }),
    ],
  })
  for (const [file, source] of [
    ['input.yaml', stringify(document)],
    ['input.json', JSON.stringify(document)],
  ] as const) {
    files[file] = source
    const response = checked(await call(['validate', 'input', '-f', file], false)) as {
      document: unknown
    }
    editor.draft(source)
    editor.inspect()
    assert.equal(editor.fault, '')
    assert.deepEqual(response.document, editor.preview?.document)
    assert.equal(session.revision, 1)
    const broken = source.replace('KeyW', 'KeyWW')
    files[file] = broken
    editor.draft(broken)
    editor.inspect()
    const refused = await call(['validate', 'input', '-f', file], false)
    assert.ok(!refused.ok)
    assert.equal(refused.error.code, 'input.channel')
    assert.ok(refused.locations?.length)
    assert.equal(editor.fault, refused.error.code + ' · ' + refused.error.path.join('.'))
  }
  session.close()
})
test('I25 · a canvas and a local command owner share edits, undo and ordered trace', async () => {
  const { session, editor, files, call } = fixture()
  const channels = checked(await call(['get', 'input-channel', '--device', 'gamepad'], false)) as {
    items: { id: string }[]
  }
  assert.ok(channels.items.some((c) => c.id === 'gamepad.South'))
  assert.equal(
    channels.items.every((c) => c.id.startsWith('gamepad.')),
    true,
  )
  const info = checked(await call(['describe', 'input-action', 'Jump'])) as {
    revision: number
    item: unknown
  }
  assert.deepEqual(info.item, session.plan.document.actions[0])
  assert.equal(info.revision, 1)
  const first = await call(['inspect', 'input-mapping', 'Character'])
  assert.ok(first.ok)
  editor.patch((doc) => (doc.contexts[0]!.mappings[0]!.from = 'keyboard.KeyJ'))
  assert.equal(editor.fault, '')
  assert.equal(editor.plan.document.contexts[0]!.mappings[0]!.from, 'keyboard.KeyJ')
  files['candidate.json'] = editor.text
  editor.cancel()
  assert.equal(editor.plan.document.contexts[0]!.mappings[0]!.from, 'keyboard.Space')
  const candidate = ['input', '--file', 'candidate.json', '--base', '1']
  checked(await call(['preview', ...candidate]))
  assert.equal(session.revision, 1)
  checked(await call(['edit', ...candidate]))
  assert.equal(session.revision, 2)
  assert.equal(session.plan.document.contexts[0]!.mappings[0]!.from, 'keyboard.KeyJ')
  const stale = await call(['edit', ...candidate])
  assert.ok(!stale.ok)
  assert.equal(stale.error.code, 'input.stale')
  editor.cancel()
  editor.commit('undo')
  assert.equal(editor.fault, '')
  assert.equal(session.revision, 3)
  assert.equal(session.plan.document.contexts[0]!.mappings[0]!.from, 'keyboard.Space')
  const inject = [
    'inject',
    'input',
    'keyboard.Space',
    '--player',
    'p1',
    '--raw',
    '--value',
    'true',
    '--sequence',
    '1',
    '--at-us',
    '2000',
  ]
  const denied = await call(inject, true, true)
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  assert.equal(session.diagnostics().outstanding, 0)
  checked(await call(inject))
  checked(
    await call([
      'inject',
      'input',
      'keyboard.Space',
      '--player',
      'p1',
      '--raw',
      '--value',
      'false',
      '--sequence',
      '2',
      '--at-us',
      '3000',
    ]),
  )
  editor.step(4)
  assert.equal(editor.fault, '')
  assert.deepEqual(
    editor.events.map((event) => event.phase),
    ['started', 'triggered', 'completed'],
  )
  const snapshot = checked(await call(['trace', 'input'])) as {
    revision: number
    trace: input.Trace[]
    metrics: Record<string, number>
  }
  assert.ok(!('responses' in snapshot))
  const { revision, trace, metrics } = snapshot
  assert.ok(trace.length)
  assert.equal(revision, 3)
  assert.deepEqual(trace, session.trace())
  assert.deepEqual(metrics, session.metrics())
  assert.equal(metrics['input.actions.triggered'], 1)
  const prom = checked(await call(['trace', 'input', '--export', 'prometheus']))
  assert.equal(prom, checked(input.telemetry(session)).prometheus)
  const otlp = checked(await call(['trace', 'input', '--export', 'otlp']))
  assert.match(JSON.stringify(otlp), /"name":"input.actions.triggered"/)
  assert.doesNotMatch(JSON.stringify(otlp), /keyboard.Space|"sourceId"/)
  const recording = checked(await call(['record', 'input', '--kind', 'semantic'])) as {
    recording: input.Recording
  }
  assert.deepEqual(recording.recording.commands, [])
  assert.ok(session.recording().commands.length)
  files['capture.json'] = JSON.stringify(recording.recording)
  const replayed = checked(await call(['replay', 'input', 'capture.json', '--kind', 'semantic'])) as {
    events: input.ActionEvent[]
  }
  assert.deepEqual(replayed.events, editor.events)
  assert.equal(session.revision, 3)
  session.close()
})
test('I25 · a read-only trace joins only retained gameplay outcomes for this player and event', async () => {
  let reads = 0
  const history: InputResponse[] = []
  const { editor, session, call } = fixture(undefined, () => {
    reads++
    return history
  })
  const trace = async () =>
    checked(await call(['trace', 'input'], true, true)) as { responses: unknown[] }
  assert.deepEqual((await trace()).responses, [])
  assert.equal(reads, 0)
  editor.step(1, { channel: 'keyboard.Space', value: true })
  const { scope, generation, player, sequence, actionId, lifetime, atUs, cut, revision } =
    editor.events.find((entry) => entry.phase === 'triggered')!
  const identity = { scope, generation, player, sequence, actionId, atUs }
  const outcome = { kind: 'Activated', commitVersion: 4, failures: [] } as const
  const response: InputResponse = {
    ...identity,
    lifetime,
    transition: 'Pressed',
    tag: 'PrivateTag',
    systemId: 3,
    outcomes: [{ ...outcome, reason: 'PrivateReason', activation: 1, ability: 2 }],
  }
  history.push(
    { ...response, scope: 'other' },
    { ...response, generation: generation + 1 },
    { ...response, player: 'p2' },
    { ...response, actionId: 'Sprint' },
    { ...response, sequence: sequence + 1 },
    { ...response, atUs: atUs + 1 },
    { ...response, transition: 'Cancelled' },
    response,
  )
  assert.deepEqual((await trace()).responses, [
    { ...identity, cut, revision, transition: 'Pressed', outcomes: [outcome] },
  ])
  checked(await call(['trace', 'input', '--export', 'otlp']))
  checked(await call(['trace', 'input', '--export', 'prometheus']))
  assert.equal(reads, 1)
  session.close()
})
test('I25 · no fallback across owner, generation, file, read-only or workspace boundaries', async () => {
  const { session, call, files } = fixture()
  files['input.json'] = JSON.stringify(session.plan.document)
  for (const [args, code] of [
    [['trace', 'input', '--session', 'local', '--generation', '2'], 'input.generation'],
    [['trace', 'input', '--session', 'unknown', '--generation', '1'], 'input.forbidden'],
    [
      ['get', 'input-action', '--file', 'input.json', '--session', 'local', '--generation', '1'],
      'input.conflict',
    ],
    [
      ['record', 'input', '--output', 'capture.json', '--session', 'local', '--generation', '1'],
      'permission.denied',
    ],
  ] as const) {
    const response = await call([...args], false)
    assert.ok(!response.ok)
    assert.equal(response.error.code, code)
  }
  const args = ['inject', 'input', 'Jump', '-f', 'input.json', '--value', 'true', '--player', 'p1']
  assert.equal((await call(args, false, true)).ok, false)
  const isolated = checked(await call(args, false)) as { isolated: boolean; events: input.ActionEvent[] }
  assert.equal(isolated.isolated, true)
  assert.equal(isolated.events.filter((e) => e.phase === 'triggered').length, 1)
  assert.equal(session.diagnostics().outstanding, 0)
  assert.deepEqual(
    session.trace().filter((t) => t.phase === 'triggered'),
    [],
  )
  session.close()
})
test('I25 · replay uses the owner’s grants and file replay is isolated from its editor session', async () => {
  for (const grant of [false, true]) {
    const { session, editor, call, files } = fixture(
      grant ? (request) => request.kind === 'raw' : undefined,
    )
    editor.step(1, { channel: 'keyboard.Space', value: true })
    editor.step(1, { channel: 'keyboard.Space', value: false })
    const recording = session.recording()
    files['recording.json'] = JSON.stringify(recording)
    files['input.json'] = JSON.stringify(recording.document)
    const replay = ['replay', 'input', 'recording.json', '--kind', 'raw']
    const connected = await call(replay)
    assert.equal(connected.ok, grant)
    if (grant)
      assert.deepEqual((checked(connected) as { events: input.ActionEvent[] }).events, editor.events)
    const file = checked(await call([...replay, '-f', 'input.json'], false)) as {
      events: input.ActionEvent[]
    }
    assert.deepEqual(file.events, editor.events)
    assert.deepEqual(session.recording(), recording)
    session.close()
  }
})
test('I25 · a profile preview stores settings by mapping ID and preserves unbound preferences', () => {
  const { session, editor } = fixture()
  const profile = {
    version: 1,
    player: session.player,
    base: session.revision,
    overrides: {
      'Character.jumpKey': { channel: 'keyboard.KeyJ' },
      'Character.sprint': { toggle: true },
      'Character.stick': { deadZone: 0.25, scale: 1.2, invert: true },
      'Vehicle.accelerate': { scale: 0.8 },
    },
  }
  editor.loadProfile(JSON.stringify(profile))
  assert.equal(editor.fault, '')
  assert.deepEqual(editor.profile(), profile)
  assert.match(editor.note, /Vehicle.accelerate/)
  assert.equal(session.plan.document.contexts[0]!.mappings[0]!.from, 'keyboard.Space')
  editor.commit('edit')
  assert.deepEqual(editor.profile(), profile)
  assert.equal(session.plan.document.contexts[0]!.mappings[0]!.from, 'keyboard.KeyJ')
  editor.loadProfile(JSON.stringify({ ...profile, player: 'p2' }))
  assert.match(editor.fault, /input.scope/)
  editor.patch((doc) => (doc.contexts[0]!.mappings[0]!.from = 'keyboard.KeyWW'))
  assert.ok(editor.fault)
  editor.patch((doc) => (doc.contexts[0]!.mappings[0]!.from = 'keyboard.KeyP'))
  assert.equal(editor.fault, '')
  editor.cancel()
  assert.deepEqual(editor.profile(), profile)
  session.close()
})
test('I25 · an attached inspector never owns the runtime clock or a separate replay grant', () => {
  const session = openExample()
  const inspector = new InputDesk(session, {})
  inspector.step(1, { channel: 'keyboard.Space', value: true })
  assert.equal(session.throughUs, -1)
  assert.equal(session.diagnostics().queued, 1)
  inspector.step(200)
  assert.equal(session.throughUs, -1)
  checked(session.advance(2000))
  inspector.replay('raw', 1)
  assert.ok(inspector.fault)
  const allowed = new InputDesk(session, { authorizeReplay: (request) => request.kind === 'raw' })
  allowed.replay('raw', 2)
  assert.equal(allowed.fault, '')
  assert.deepEqual(allowed.replayed, session.recording().events)
  assert.equal(session.throughUs, 2000)
  session.close()
})
