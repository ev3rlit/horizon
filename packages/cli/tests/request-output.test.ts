import assert from 'node:assert/strict'
import { writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { processRun } from './process.js'
import { project } from './sessions.js'

const tag = ['--request-id', 'transit']
function stored(args: string[]) {
  const emitted = processRun([...args, ...tag, '--emit-command'])
  assert.equal(emitted.status, 0, emitted.stderr)
  assert.equal(emitted.stderr, '')
  return emitted.stdout
}
function same(actual: ReturnType<typeof processRun>, direct: ReturnType<typeof processRun>) {
  assert.equal(actual.status, direct.status, actual.stderr || actual.stdout)
  assert.equal(actual.stderr, direct.stderr)
  assert.equal(actual.stdout, direct.stdout)
}
test('saved pass-through requests reproduce the original wire output and can feed the next command', async (t) => {
  const { flags, dir, call } = await project(t)
  const args = ['validate', 'game', ...flags, '-f', 'game.yaml', '--pass-through']
  const request = stored(args)
  await writeFile(join(dir, 'check.json'), request)
  for (const format of [[], ['--json'], ['--format', 'yaml']]) {
    const direct = processRun([...args, ...tag, ...format])
    assert.equal(direct.status, 0, direct.stderr)
    const raw = processRun(['--request', '-', ...flags, ...format], request)
    same(raw, direct)
    same(processRun(['--request', 'check.json', ...flags, ...format]), direct)
    assert.ok(call(['compile', 'game', '--stdin'], 0, raw.stdout).value.entities.length)
  }
  const piped = stored(['compile', 'game', '--stdin', ...flags, '--pass-through'])
  await writeFile(join(dir, 'compile.json'), piped)
  const direct = processRun([...args, ...tag])
  const replay = processRun(['--request', 'compile.json', ...flags], direct.stdout)
  assert.equal(replay.status, 0, replay.stderr)
  assert.equal(JSON.parse(replay.stdout).entities[0].id, 'Scout')
  const broken = processRun(['--request', 'compile.json', ...flags, '--json'], '{')
  assert.equal(broken.status, 1)
  assert.equal(JSON.parse(broken.stdout).requestId, 'transit')
  assert.equal(JSON.parse(broken.stdout).error.code, 'input.syntax')
})
test('saved event streams have identical NDJSON records, cancellation errors and request IDs', async (t) => {
  const { create, call, flags, dir } = await project(t)
  call(create)
  for (const options of [[], ['--filter', 'effect.*', '--limit', '1'], ['--after', '99999']]) {
    const args = ['watch', 'events', '--session', 'summit', ...flags, ...options]
    const req = stored(args)
    const fmt = ['--format', 'ndjson']
    const direct = processRun([...args, ...tag, ...fmt])
    same(processRun(['--request', '-', ...flags, ...fmt], req), direct)
  }
  const missing = stored(['watch', 'entity', 'Scout', '--session', 'missing', ...flags])
  await writeFile(join(dir, 'watch.json'), missing)
  const failed = processRun(['--request', 'watch.json', ...flags, '--format', 'ndjson'])
  assert.equal(failed.status, 1)
  assert.equal(failed.stdout, '')
  const issued = JSON.parse(failed.stderr)
  assert.equal(issued.requestId, 'transit')
  assert.equal(issued.error.code, 'session.unavailable')
  const idle = stored([
    'watch',
    'events',
    '--session',
    'summit',
    '--filter',
    'entity.*',
    '--follow',
    ...flags,
  ])
  const timeout = processRun(
    ['--request', '-', ...flags, '--format', 'ndjson', '--timeout', '300'],
    idle,
  )
  assert.equal(timeout.status, 1)
  assert.equal(timeout.stdout, '')
  assert.equal(JSON.parse(timeout.stderr).requestId, 'transit')
  assert.equal(JSON.parse(timeout.stderr).error.code, 'task.timeout')
})
test('unsupported output is rejected before any saved mutation and preserves its own identity', async (t) => {
  const { create, flags, dir } = await project(t)
  const before = await readdir(dir)
  const req = stored([...create, ...flags])
  const failed = processRun(['--request', '-', ...flags, '--format', 'ndjson'], req)
  assert.equal(failed.status, 1)
  assert.equal(failed.stdout, '')
  assert.equal(JSON.parse(failed.stderr).error.code, 'format.unsupported')
  assert.equal(JSON.parse(failed.stderr).requestId, 'transit')
  assert.deepEqual(await readdir(dir), before)
  const version = stored(['version'])
  same(processRun(['--request', '-'], version), processRun(['version', ...tag]))
})
