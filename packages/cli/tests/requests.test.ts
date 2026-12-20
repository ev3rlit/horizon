import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { createRegistry, execute } from '../src/index.js'
import { repositoryEnvironment } from './repository.js'
import { cli, processRun, root, scout } from './process.js'
import { project } from './sessions.js'

const path = 'packages/cli/examples/inspect-scout.command.json'
const fixture = JSON.parse(await readFile(join(root, path), 'utf8'))

test('argv, JSON file, YAML stdin and SDK use one canonical command and one response', async () => {
  // The proposal can be supplied outside a clean checkout. When available
  // it remains the independent reference for the distributed request.
  const proposal = join(root, 'docs/features/verb-first-cli/inspect-scout.command.json')
  if (existsSync(proposal)) {
    assert.deepEqual(fixture, JSON.parse(await readFile(proposal, 'utf8')))
    assert.deepEqual(
      cli(['--request', 'docs/features/verb-first-cli/inspect-scout.command.json']),
      cli(['--request', path]),
    )
  }
  const args = [...scout, '--request-id', fixture.requestId, '--emit-command']
  for (const format of [[], ['--json'], ['--format', 'yaml']]) {
    const result = processRun([...args, ...format])
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stderr, '')
    assert.deepEqual(parse(result.stdout), fixture)
  }
  const expected = await execute(fixture, repositoryEnvironment(), createRegistry())
  assert.equal(expected.ok, true)
  assert.deepEqual(cli(['--request', path]), expected)
  assert.deepEqual(cli(['--request=-', '--input-format', 'yaml'], 0, stringify(fixture)), expected)
  const report = cli(['validate', 'command', '-f', path]).value
  assert.deepEqual(report.command, fixture)
  assert.equal(report.valid, true)
  assert.ok(report.permissions.includes('execute'))
  const through = processRun(['validate', 'command', '--stdin', '--pass-through'], stringify(fixture))
  assert.deepEqual(JSON.parse(through.stdout), fixture)
})

test('validation is bounded to registration, arguments and host permissions without executing edits', async (t) => {
  const { call, dir } = await project(t)
  const names = await readdir(dir)
  const out = processRun([
    'create',
    'project',
    'summit',
    '--emit-command',
    '--project',
    dir,
    '--request-id',
    'save',
  ])
  assert.equal(out.status, 0, out.stderr)
  const saved = out.stdout
  assert.equal(call(['validate', 'command', '--stdin'], 0, saved).value.effect, 'edit')
  const denied = call(['--request', '-', '--read-only'], 1, saved)
  assert.equal(denied.requestId, 'save')
  assert.equal(denied.error.code, 'permission.denied')
  assert.equal(call(['--request', '-'], 1, JSON.stringify(fixture)).error.code, 'context.project')
  assert.deepEqual(await readdir(dir), names)
  const commit = call(['--request', '-'], 0, saved)
  assert.equal(commit.requestId, 'save')
  assert.ok((await readdir(dir)).includes('summit.project.json'))
})

test('a request cannot consume standard input twice and a file request can receive stdin', async (t) => {
  const { dir, call } = await project(t)
  const args = ['validate', 'game', '--stdin', '--project', dir, '--emit-command']
  const cmd = processRun(args)
  assert.equal(cmd.status, 0, cmd.stderr)
  assert.equal(call(['--request', '-'], 1, cmd.stdout).error.code, 'input.conflict')
  await writeFile(join(dir, 'command.json'), cmd.stdout)
  const game = await readFile(join(dir, 'game.yaml'), 'utf8')
  assert.deepEqual(
    call(['--request', 'command.json'], 0, game).value,
    call(['validate', 'game', '--stdin'], 0, game).value,
  )
})

test('transport failures are structured, unambiguous and never execute malformed requests', () => {
  for (const raw of [
    { ...fixture, permissions: ['edit'] },
    { ...fixture, resource: { kind: 'entity' } },
    { ...fixture, verb: 'unregistered' },
    { ...fixture, arguments: { ...fixture.arguments, permissions: ['edit'] } },
  ]) {
    assert.equal(cli(['--request', '-'], 1, JSON.stringify(raw)).requestId, fixture.requestId)
    cli(['validate', 'command', '--stdin'], 1, stringify(raw))
  }
  assert.equal(cli(['--request', '-'], 1, '{"verb":').error.code, 'input.syntax')
  for (const args of [
    ['--emit-command'],
    ['--stdin'],
    ['--request-id', 'replacement'],
    ['--pass-through'],
  ])
    cli(['--request', path, ...args], 1)
  cli(['inspect', 'entity', '--emit-command'], 1)
  cli(['help', '--emit-command'], 1)
})
