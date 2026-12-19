import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { cli, entry, expedition, processRun, root } from './process.js'

test('truncation, duplicate keys, multiple YAML documents, input conflicts and code fail closed', () => {
  const args = ['validate', 'game', '--stdin']
  for (const source of [
    '{"version":1,',
    '{"version":1,"versi\\u006fn":1}',
    'version: 1\nversion: 1',
    'version: 1\n---\nversion: 1',
    'a: &copy [a]\nb: *copy',
  ]) {
    assert.equal(cli(args, 1, source).error.code, 'input.syntax', source)
  }
  assert.equal(cli([...args, '--file', expedition], 1).error.code, 'input.conflict')
  assert.equal(cli([...args, '--file', '-'], 1).error.code, 'input.conflict')
  assert.equal(cli([...args, '--progressive'], 1).error.code, 'option.unknown')
  assert.equal(cli(['validate', 'game', '-f', 'works/library.ts'], 1).error.code, 'input.format')
  assert.equal(cli(['validate', 'game', '-f', '../outside.json'], 1).error.code, 'file.scope')
  assert.equal(cli(['validate', 'game', '-f', 'missing.json'], 1).error.code, 'input.read')
  assert.equal(
    cli(['validate', 'game', '-f', expedition, '--file', expedition], 1).error.code,
    'option.duplicate',
  )
  const conflict = processRun(['get', 'verbs', '--json', '--format', 'text'])
  assert.equal(conflict.status, 1)
  assert.equal(JSON.parse(conflict.stdout).error.code, 'option.duplicate')
  assert.equal(conflict.stderr, '')
})

test('delayed stdin waits for the complete declaration, then releases the stream', async () => {
  const input = readFileSync(root + expedition, 'utf8')
  const child = spawn(process.execPath, [...entry, 'validate', 'game', '--stdin', '--format=json'], {
    cwd: root,
    timeout: 10000,
  })
  let out = '',
    err = ''
  child.stdout.on('data', (data) => (out += data))
  child.stderr.on('data', (data) => (err += data))
  const done = once(child, 'close')
  child.stdin.write(input.slice(0, 20))
  await wait(450)
  assert.equal(out, '')
  child.stdin.end(input.slice(20))
  assert.deepEqual(await done, [0, null])
  assert.equal(err, '')
  assert.equal(JSON.parse(out).value.valid, true)
})

test('a non-interactive command never blocks on an open pipe', async () => {
  const child = spawn(
    process.execPath,
    [...entry, 'compile', 'game', '--stdin', '--timeout=60', '--non-interactive', '--json'],
    { cwd: root, timeout: 5000 },
  )
  let out = '',
    err = ''
  child.stdout.on('data', (data) => (out += data))
  child.stderr.on('data', (data) => (err += data))
  const done = once(child, 'close')
  child.stdin.write('{"version":1,')
  assert.deepEqual(await done, [1, null])
  assert.equal(JSON.parse(out).error.code, 'input.timeout')
  assert.equal(err, '')
})
