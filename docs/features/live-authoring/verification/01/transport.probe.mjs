// From repository root: node --import tsx docs/features/live-authoring/verification/01/transport.probe.mjs
// Exercise existing transports in isolation. No live agent, renderer or product code changes.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createProjectHost } from '../../../../../desktop/project.cjs'
import { localEnvironment } from '../../../../../packages/cli/src/node.ts'
import { openNative } from '../../../../../examples/procedural-modeling/pickup/project-files.ts'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject, openModelProject } from 'everlight-engine/modeling'

const root = fileURLToPath(new URL('../../../../../', import.meta.url))
const result = (message) => {
  assert.equal(message.ok, true, JSON.stringify(message.error))
  return message.value
}
async function child(args, input = '', attached = false) {
  const env = { ...process.env }
  delete env.EVERLIGHT_INTERFACE_CHANNEL
  if (attached) env.EVERLIGHT_INTERFACE_CHANNEL = '1'
  const peer = spawn(process.execPath, ['--import', 'tsx', ...args], {
    cwd: root,
    env,
    stdio: attached ? ['pipe', 'pipe', 'pipe', 'ipc'] : 'pipe',
    timeout: 120_000,
  })
  const output = []
  const errors = []
  peer.stdout.on('data', (part) => output.push(part))
  peer.stderr.on('data', (part) => errors.push(part))
  peer.stdin.end(input)
  const [code, signal] = await once(peer, 'close')
  const stdout = Buffer.concat(output).toString().trim()
  assert.ok(!signal && stdout, signal || Buffer.concat(errors).toString())
  return { code, stdout }
}
async function inventory(mode) {
  const messages = [
    {
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'probe', version: '1' },
      },
    },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
  ]
  if (mode === 'normal') {
    const path = join(root, 'examples/procedural-modeling/pickup/talus.model.json')
    const project = JSON.parse(await readFile(path, 'utf8'))
    messages.push({
      id: 3,
      method: 'tools/call',
      params: {
        name: 'everlight.run',
        arguments: { project },
      },
    })
  }
  const input = messages.map((item) => JSON.stringify({ jsonrpc: '2.0', ...item })).join('\n') + '\n'
  const args = ['scripts/runtime-mcp.mjs']
  if (mode === 'player') args.push('--interface')
  const { code, stdout } = await child(args, input, mode === 'bound')
  assert.equal(code, 0)
  const replies = stdout.split('\n').map((s) => JSON.parse(s))
  const tools = replies.find((r) => r.id === 2).result.tools.map((t) => t.name)
  assert.ok(tools.length > 0)
  if (mode === 'normal') {
    const failure = replies.find((r) => r.id === 3).result.structuredContent.error
    assert.equal(failure.code, 'schema.invalid')
    assert.deepEqual(failure.path, ['kind'])
    console.log(JSON.stringify({ runPackage: failure.code, path: failure.path }))
  }
  console.log(JSON.stringify({ mcp: mode, tools }))
  return tools
}

const folder = await mkdtemp(join(tmpdir(), 'everlight-transport-'))
const entry = 'project.yaml'
async function cli(verb, ...options) {
  const { code, stdout } = await child([
    'packages/cli/src/main.ts',
    verb,
    'model',
    '--project',
    folder,
    '-f',
    entry,
    '--json',
    ...options,
  ])
  const message = JSON.parse(stdout)
  assert.equal(code === 0, message.ok)
  return message
}
const edit = (length, revision, ...options) =>
  cli(
    'edit',
    '--call',
    'talus',
    '--field',
    'bedLength',
    '--value',
    String(length),
    '--expected-revision',
    revision,
    '--request-id',
    'probe-' + length,
    ...options,
  )
const host = createProjectHost({ select: async () => folder, notify: () => {} })
let doc
let subscription
try {
  await cp(join(root, 'examples/procedural-modeling/pickup/talus'), folder, { recursive: true })
  const packageText = await openNative(host)
  const source = result(readModelProjectSync({ packageText }))
  doc = result(
    openModelProject(result(compileModelProject(source)), {
      scope: { id: 'talus', generation: 1 },
    }),
  )
  const before = doc.read()
  assert.equal(before.values.bedLength, 1580)

  // A folder chosen for import is not necessarily an activatable world project.
  const { session } = result(await host.run({ kind: 'choose' }))
  result(await host.run({ kind: 'read', session, path: entry }))
  const activate = await host.run({ kind: 'activate', session })
  const watch = await host.run({ kind: 'watch', session })
  result(await host.run({ kind: 'release', session }))
  assert.equal(activate.error?.code, 'project.document')
  assert.equal(watch.error?.code, 'project.expired')
  console.log(JSON.stringify({ activate: activate.error.code, watch: watch.error.code }))

  const initial = result(await cli('inspect', '--read-only'))
  assert.equal(initial.model.digest, source.digest)
  const denied = await edit(1830, initial.revision, '--read-only')
  assert.equal(denied.error?.code, 'permission.denied')
  console.log(JSON.stringify({ readOnlyEdit: denied.error.code }))
  // The CLI's Node adapter has a name-based wake-up distinct from the desktop world watcher.
  subscription = localEnvironment(folder).subscribeFile(entry)
  let current = initial
  for (const length of [2080, 1780]) {
    const changed = result(await edit(length, current.revision))
    let timer
    try {
      await Promise.race([
        subscription.next(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('Missing Node file change')), 5000)
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
    const next = result(await cli('inspect', '--read-only'))
    assert.notEqual(current.revision, next.revision)
    assert.equal(changed.savedRevision, next.revision)
    assert.equal(changed.model.digest, next.model.digest)
    assert.equal(changed.versions.view, null)
    assert.equal(next.model.values.bedLength, length)
    assert.equal(doc.read().revision, before.revision)
    assert.equal(doc.read().source.digest, before.source.digest)
    assert.equal(doc.read().values.bedLength, 1580)
    console.log(
      JSON.stringify({
        nodeFileWake: true,
        file: next.model.values.bedLength,
        open: doc.read().values.bedLength,
        savedRevisionMatchesInspect: true,
        versions: changed.versions,
      }),
    )
    current = next
  }
  const path = join(folder, entry)
  const latest = await readFile(path, 'utf8')
  // The same requestId sent again after another commit is not a receipt lookup.
  const conflict = await edit(2080, initial.revision)
  assert.equal(conflict.requestId, 'probe-2080')
  assert.equal(conflict.error?.code, 'revision.conflict')
  assert.equal(await readFile(path, 'utf8'), latest)

  // Positive control for an explicit transfer of the current root into this same document.
  const job = result(
    await doc.stageSource({
      scope: before.scope,
      revision: before.revision,
      changes: [{ path: entry, beforeDigest: before.source.digests[entry], text: latest }],
    }),
  )
  result(job.complete())
  assert.equal(doc.read().source.digest, current.model.digest)
  assert.equal(doc.read().values.bedLength, 1780)
  assert.equal(doc.read().revision, 1)
  console.log(JSON.stringify({ replay: conflict.error.code, explicitStage: 1780, revision: 1 }))
  result(doc.undo(doc.read().revision))
  assert.equal(doc.read().values.bedLength, 1580)
  assert.equal(await readFile(path, 'utf8'), latest)
  console.log(JSON.stringify({ undo: 1580, disk: current.model.values.bedLength }))
} finally {
  subscription?.close()
  doc?.dispose()
  host.dispose()
  await rm(folder, { recursive: true, force: true })
}

// Inspect only the actual tool registries. The bound case supplies IPC, without a game or authority.
const normal = await inventory('normal')
const player = await inventory('player')
const bound = await inventory('bound')
assert.ok(normal.includes('everlight.compile'))
assert.ok(player.includes('everlight.interface_list'))
assert.ok(bound.includes('everlight.get_interface'))
assert.ok(![...normal, ...player, ...bound].some((name) => /model|canvas|widget/.test(name)))
