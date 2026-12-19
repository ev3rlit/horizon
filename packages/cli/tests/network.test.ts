import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { compileNetwork, networkSchema, protocolSchema } from '../../../src/engine/network/index.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const path = 'packages/cli/examples/lift.'
const file = path + 'network.yaml'
const inputs = path + 'replay.json'
const actions = path + 'peer.yaml'
const spec = parse(readFileSync(root + file, 'utf8'))
const recording = JSON.parse(readFileSync(root + inputs, 'utf8'))
const params = ['-f', file, '--replay', inputs]
test('network declaration links, portable schema and composition use the public API', async (t) => {
  const { call, dir } = await project(t)
  const plan = compileNetwork(spec)
  assert.deepEqual(cli(['compile', 'network', '-f', file]).value, plan.ir)
  assert.equal(cli(['validate', 'network', '-f', file]).value.fields, 2)
  assert.deepEqual(cli(['get', 'schema', 'network']).value, networkSchema.toJSONSchema({ io: 'input' }))
  assert.deepEqual(
    cli(['get', 'schema', 'protocol']).value,
    protocolSchema.toJSONSchema({ io: 'input' }),
  )
  await writeFile(join(dir, 'fields.json'), JSON.stringify(spec.fields))
  assert.deepEqual(
    call(['compose', 'network', '--stdin', '--with', 'fields.json'], 0, JSON.stringify(spec.game)).value,
    plan.ir,
  )
  const result = cli(
    ['validate', 'network', '--stdin'],
    1,
    JSON.stringify({ ...spec, fields: [...spec.fields, spec.fields[0]] }),
  )
  assert.equal(result.error.code, 'network.duplicate')
  assert.deepEqual(result.error.path, ['fields', 2, 'signal'])
})
test('peer projection matches the current inspector and does not return the source or private fields', async () => {
  for (const peer of ['Ada', 'Bo']) {
    const args = ['inspect', 'network', ...params, '--peer', peer, '--at', '100ms']
    const packet = cli(args).value
    const host = compileNetwork(spec).server('inspector', { inputs: recording })
    try {
      assert.ok(host.advanceTo(0.1).ok)
      const joined = host.join(peer)
      assert.ok(joined.ok)
      assert.deepEqual(packet, joined.value)
    } finally {
      host.dispose()
    }
    assert.equal(packet.fields[0].value, 10.01)
    assert.equal(packet.fields.length, peer === 'Ada' ? 2 : 1)
    assert.doesNotMatch(JSON.stringify(packet), /fuel|rules|switch|game/)
    const oracle = processRun([file, '--peer=' + peer, '--replay=' + inputs, '--at=100ms'], '', [
      '--import',
      'tsx',
      'scripts/inspect-game.ts',
    ])
    assert.equal(oracle.status, 0, oracle.stderr)
    assert.deepEqual(JSON.parse(oracle.stdout).value, packet)
    assert.deepEqual(
      cli(['validate', 'protocol', '--stdin'], 0, JSON.stringify({ ok: true, value: packet })).value,
      { valid: true, kind: 'snapshot' },
    )
  }
})
test('offline replica replay reconciles prediction, interpolation, redelivery and reconnection', async () => {
  const args = ['replay', 'network', ...params, '--peer', 'Ada', '--actions', actions]
  const result = cli([...args, '--request-id', 'network-1'])
  const { steps, epoch, tick, processed, values } = result.value
  assert.equal(epoch, 2)
  assert.equal(tick, 100000)
  assert.equal(processed, 1)
  assert.deepEqual(values, { 'Lift.x': 10.01, 'Lift.count': 1 })
  assert.equal(steps[1].value, 2.5)
  assert.equal(steps[2].sequence, 1)
  assert.equal(steps[2].predicted, 2)
  assert.deepEqual(steps[3].corrections, [{ field: 'Lift.count', predicted: 2, actual: 1 }])
  assert.doesNotMatch(JSON.stringify(result.value), /fuel|rules|switch|game/)
  const registry = createRegistry()
  const command = parseArgv(args, registry, 'network-1', root).command
  const actual = await execute(command, localEnvironment(root), registry)
  assert.deepEqual(actual, result)
  const viewer = cli(['replay', 'network', ...params, '--peer', 'Bo']).value
  assert.deepEqual(viewer.values, { 'Lift.x': 10.01 })
  assert.doesNotMatch(JSON.stringify(viewer), /count|fuel|rules|switch|game/)
  const denied = cli(['replay', 'network', ...params, '--peer', 'Bo', '--actions', actions], 1)
  assert.equal(denied.error.code, 'network.authority')
  assert.deepEqual(denied.error.path, ['actions', 2])
  assert.equal(denied.locations[0].file, actions)
  assert.deepEqual(denied.locations[0].source, [2])
  const { start, end } = denied.locations[0]
  assert.equal(parse(readFileSync(root + actions, 'utf8').slice(start.offset, end.offset)).kind, 'send')
  assert.deepEqual(denied.observed.values, { 'Lift.x': 5 })
})
test('untrusted action streams cannot bypass peer policy, ordering or the in-process transport', async (t) => {
  const { dir, call } = await project(t)
  const args = ['replay', 'network', '--peer', 'Ada', '--stdin', '--actions', 'steps.json']
  for (const [steps, code] of [
    [[{ kind: 'send', at: 0, field: 'Lift.x', value: 10 }], 'network.authority'],
    [[{ kind: 'sample', at: 0, field: 'Lift.fuel', time: 0 }], 'network.hidden'],
    [
      [
        { kind: 'sync', at: '1s' },
        { kind: 'sync', at: '1ms' },
      ],
      'actions.order',
    ],
    [[{ kind: 'send', at: 0, field: 'Lift.count', value: 1, repeat: 1000 }], 'schema.invalid'],
    [[{ kind: 'sync', at: 0, url: 'https://example.invalid' }], 'schema.invalid'],
  ] as const) {
    await writeFile(join(dir, 'steps.json'), JSON.stringify(steps))
    const error = call(args, 1, JSON.stringify(spec)).error
    assert.equal(error.code, code)
  }
  assert.equal(cli(['inspect', 'network', '-f', file], 1).error.code, 'schema.invalid')
  assert.equal(
    cli(['inspect', 'network', '-f', file, '--peer', 'Bo', '--endpoint', 'untrusted'], 1).error.code,
    'option.unknown',
  )
})
