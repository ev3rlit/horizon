import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../../../', import.meta.url))
export const entry = ['--import', 'tsx', root + 'packages/cli/src/main.ts']
export const expedition = 'works/expedition.compose.yaml'
export const replay = 'works/expedition.replay.json'
export const scout = [
  'inspect',
  'entity',
  'Scout',
  '--file',
  expedition,
  '--replay',
  replay,
  '--at',
  '5.5s',
]

export function processRun(args: string[], input?: string | Uint8Array, command = entry, cwd = root) {
  const result = spawnSync(process.execPath, [...command, ...args], {
    cwd,
    input: input ?? '',
    encoding: 'utf8',
    timeout: 15000,
    maxBuffer: 8 * 1024 * 1024,
  })
  assert.ifError(result.error)
  assert.equal(result.signal, null)
  return result
}
export function cli(args: string[], status = 0, input?: string | Uint8Array) {
  const result = processRun([...args, '--json'], input)
  assert.equal(result.status, status, result.stderr || result.stdout)
  assert.equal(result.stderr, '')
  assert.equal(result.stdout.trimEnd().split('\n').length, 1)
  const body = JSON.parse(result.stdout)
  assert.equal(body.protocolVersion, '1')
  assert.equal(body.ok, status === 0)
  return body
}
