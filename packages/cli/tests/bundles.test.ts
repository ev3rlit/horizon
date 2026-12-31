import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import * as bundle from 'everlight-engine/bundle'
import { math } from 'everlight-engine/operation'
import { createRegistry, execute, type Environment } from '../src/index.js'
import { parseArgv } from '../src/cli.js'

const registry = createRegistry()
const sha = (raw: string) => 'sha256:' + createHash('sha256').update(raw).digest('hex')
const origin = {
  part: 'wave',
  revision: 'r1',
  path: ['args', 1],
  document: ['value', 'args', 1],
  calls: [],
}
const site = { part: 'wave', key: 'math.sin@1', origin, witness: ['wave', 'mul', 'math.sin@1'] }
const content = {
  version: 1,
  status: 'verified',
  fingerprint: sha('wave'),
  target: { platform: 'browser' },
  kept: [site, { ...site, key: 'mul' }],
  removed: [{ key: 'model_vector_length', absentInOutput: true }],
}
const signed = { ...content, digest: sha(JSON.stringify(content)) }
const invoke = (id: string, report: unknown, flags: string[] = [], blocked = false) => {
  const env: Environment = {
    project: '.',
    permissions: blocked ? ['read'] : ['read', 'filesystem'],
    read: async (file) => {
      if (blocked) assert.fail('read without permission')
      assert.equal(file, 'report.json')
      return JSON.stringify(report, null, 2)
    },
  }
  const argv = ['describe', 'bundle', id, '--file', 'report.json', '--json', ...flags]
  return execute(parseArgv(argv, registry, 'bundle').command, env, registry)
}
test('describe bundle accepts the pending report of a composed operation', async () => {
  const input = bundle.operation('wave', math.multiply(2, math.sin(0.5)))
  if (!input.ok) assert.fail(JSON.stringify(input.error))
  const build = bundle.plan(input.value, bundle.target())
  if (!build.ok) assert.fail(JSON.stringify(build.error))
  const { report } = build.value
  const response = await invoke('math.sin@1', report)
  if (!response.ok) assert.fail(JSON.stringify(response.error))
  assert.deepEqual(response.value, {
    version: 1,
    status: 'pending',
    fingerprint: report.fingerprint,
    digest: report.digest,
    total: 1,
    offset: 0,
    kept: report.kept.filter((row) => row.key === 'math.sin@1'),
    removed: [],
  })
})
test('describe bundle follows exact keys, part IDs, paths and pages in one local report', async () => {
  const first = await invoke('math.sin@1', signed)
  if (!first.ok) assert.fail(JSON.stringify(first.error))
  assert.deepEqual(first.value, {
    version: 1,
    status: content.status,
    fingerprint: content.fingerprint,
    digest: signed.digest,
    total: 1,
    offset: 0,
    kept: [site],
    removed: [],
  })
  const second = await invoke('wave', signed, ['--limit', '1', '--offset', '1'])
  assert.ok(second.ok)
  assert.deepEqual(second.value, { ...first.value, total: 2, offset: 1, kept: [content.kept[1]] })
  const removed = await invoke('model_vector_length', signed)
  assert.ok(removed.ok)
  assert.deepEqual(removed.value, { ...first.value, kept: [], removed: content.removed })
})
test('describe bundle checks hidden fields, version, permission and lookup before returning data', async () => {
  for (const [response, code] of [
    [await invoke('wave', { ...signed, target: { platform: 'node' } }), 'bundle.mismatch'],
    [await invoke('wave', { ...signed, version: 2 }), 'schema.invalid'],
    [await invoke('wave', signed, [], true), 'permission.denied'],
    [await invoke('math.sin', signed), 'bundle.missing'],
  ] as const) {
    assert.ok(!response.ok)
    assert.equal(response.error.code, code)
  }
})
