import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import {
  compileNetworkResult,
  network,
  replicatedFields,
  replicationContractSchema,
} from '../../../src/engine/network/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const prefix = 'packages/cli/examples/lift.'
const hostPath = prefix + 'network.yaml'
const contractPath = prefix + 'contract.yaml'
const spec = parse(readFileSync(root + hostPath, 'utf8'))
const contractText = readFileSync(root + contractPath, 'utf8')
const contract = replicationContractSchema.parse(parse(contractText))
const compose = ['compose', 'network', '-f', hostPath, '--contract', contractPath]

test('explicitly selected fields and a contract compose without exposing local state on either replica', async (t) => {
  const { call, dir } = await project(t)
  assert.deepEqual(
    cli(['get', 'schema', 'replication-contract']).value,
    replicationContractSchema.toJSONSchema({ io: 'input' }),
  )
  const validation = cli(['validate', 'replication-contract', '-f', contractPath])
  assert.deepEqual(validation.value, {
    valid: true,
    id: contract.id,
    version: 1,
    replicated: 2,
    localOnly: 1,
  })
  const fields = processRun(['get', 'replication-fields', '-f', contractPath, '--pass-through'])
  assert.equal(fields.status, 0, fields.stderr)
  assert.deepEqual(JSON.parse(fields.stdout), replicatedFields(contract))
  assert.doesNotMatch(fields.stdout, /fuel|localOnly|gondola/)
  const ir = network(spec, contract)
  assert.deepEqual(cli(compose).value, ir)
  await writeFile(join(dir, 'game.json'), JSON.stringify(spec.game))
  await writeFile(join(dir, 'contract.yaml'), contractText)
  const pipeline = call(
    ['compose', 'network', '-f', 'game.json', '--with', '-', '--contract', 'contract.yaml'],
    0,
    fields.stdout,
  )
  assert.deepEqual(pipeline.value, ir)
  const registry = createRegistry()
  const cmd = parseArgv(compose, registry, 'contract-01', root).command
  const response = await execute(cmd, localEnvironment(root), registry)
  assert.ok(response.ok)
  assert.deepEqual(response.value, ir)
  for (const peer of ['Ada', 'Bo']) {
    const args = ['replay', 'network', '--stdin', '--peer', peer, '--replay', prefix + 'replay.json']
    if (peer === 'Ada') args.push('--actions', prefix + 'peer.yaml')
    const inspected = cli(args, 0, JSON.stringify(ir)).value
    assert.doesNotMatch(JSON.stringify(inspected), /fuel|gondola|contract|localOnly/)
    if (peer === 'Ada') {
      assert.equal(inspected.epoch, 2)
      assert.deepEqual(inspected.values, { 'Lift.x': 10.01, 'Lift.count': 1 })
    } else {
      assert.deepEqual(inspected.values, { 'Lift.x': 10.01 })
      assert.doesNotMatch(JSON.stringify(inspected), /count/)
    }
  }
})
test('attaching a contract never publishes a missing field or permits a local-only field', async (t) => {
  const { call, dir } = await project(t)
  const extend = ['compose', 'network', '--stdin', '--contract', 'contract.yaml']
  await writeFile(join(dir, 'contract.yaml'), contractText)
  const missing = call(extend, 1, JSON.stringify({ ...spec, fields: [spec.fields[0]] }))
  assert.equal(missing.error.code, 'network.missingReplication')
  assert.equal(missing.locations[0].file, 'contract.yaml')
  assert.deepEqual(missing.locations[0].source, ['fields', 1, 'signal'])
  const local = {
    kind: 'replicate',
    signal: contract.fields[2].signal,
    authority: { kind: 'server' },
    policies: [],
  }
  const leaked = { ...spec, fields: [...spec.fields, local] }
  const denied = call(extend, 1, JSON.stringify(leaked))
  assert.equal(denied.error.code, 'network.localOnly')
  assert.equal(denied.error.cause.code, 'network.contract')
  assert.equal(denied.locations[1].parent, 0)
  assert.equal(denied.locations[1].file, 'contract.yaml')
  assert.equal(
    call(extend, 1, JSON.stringify(network(spec, contract))).error.code,
    'network.duplicateContract',
  )
  assert.equal(
    call(['compose', 'network', '--stdin', '--with', '-'], 1, JSON.stringify(spec)).error.code,
    'input.conflict',
  )
  assert.equal(
    call(['compose', 'network', '--stdin'], 1, JSON.stringify(spec)).error.code,
    'input.required',
  )
})
test('the host and the contract select their own files, including when the sources are separate', async (t) => {
  const { call, dir } = await project(t)
  const bad = structuredClone(spec)
  bad.fields[1].policies[0].peers.push('Bo')
  const doc = network(bad, contract)
  const expected = compileNetworkResult(doc)
  if (expected.ok) assert.fail()
  assert.equal(expected.error.code, 'network.contractScope')
  const whole = JSON.stringify(doc, null, 2)
  const compiled = join(dir, 'linked.json')
  await writeFile(compiled, whole)
  const reference = processRun([compiled, '--peer=Ada'], '', [
    '--import',
    'tsx',
    'scripts/inspect-game.ts',
  ])
  assert.equal(reference.status, 1, reference.stdout)
  const result = call(['inspect', 'network', '-f', 'linked.json', '--peer', 'Ada'], 1)
  assert.deepEqual(result.error, expected.error)
  assert.deepEqual(
    result.locations,
    JSON.parse(reference.stdout).locations.map((loc: object) => ({ ...loc, file: 'linked.json' })),
  )
  const host = JSON.stringify(bad, null, 2)
  await writeFile(join(dir, 'contract.yaml'), contractText)
  const failed = call(['compose', 'network', '--stdin', '--contract', 'contract.yaml'], 1, host)
  assert.deepEqual(failed.error, expected.error)
  const [field, policy] = failed.locations
  assert.equal(field.file, '-')
  assert.equal(policy.file, 'contract.yaml')
  assert.deepEqual(JSON.parse(host.slice(field.start.offset, field.end.offset)).peers, ['Ada', 'Bo'])
  assert.deepEqual(parse(contractText.slice(policy.start.offset, policy.end.offset)).peers, ['Ada'])
  assert.deepEqual(policy.source, ['fields', 1, 'policies', 0])
  assert.deepEqual(policy.path, ['contracts', 0, 'fields', 1, 'policies', 0])
  const columns = JSON.stringify(bad.fields)
  await writeFile(join(dir, 'fields.json'), columns)
  const separate = call(
    ['compose', 'network', '--stdin', '--with', 'fields.json', '--contract', 'contract.yaml'],
    1,
    JSON.stringify(spec.game),
  )
  assert.deepEqual(separate.error, expected.error)
  assert.equal(separate.locations[0].file, 'fields.json')
  assert.equal(separate.locations[1].file, 'contract.yaml')
  assert.deepEqual(separate.locations[0].source, [1, 'policies', 0])
})
