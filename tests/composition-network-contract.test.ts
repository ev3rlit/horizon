import test from 'node:test'
import assert from 'node:assert/strict'
import { stringify } from 'yaml'
import { z } from 'zod'
import { declarationSource } from '../packages/engine/src/authoring'
import {
  component,
  entity,
  when,
  event,
  ref,
  increment,
  payload,
  defineFeature,
  library,
  errorSchema,
  type Result,
} from '../packages/engine/src/composition'
import {
  network,
  replicationContract,
  localOnly,
  replicatedFields,
  replicate,
  serverOnly,
  visibleTo,
  clientInput,
  quantize,
  hz,
  linear,
  compileNetwork,
  compileNetworkResult,
  replica,
  networkSchema,
} from '../packages/engine/src/network'
import { reviewSource } from '../works/review'

function unwrap<T>(x: Result<T>): T {
  if (!x.ok) assert.fail(JSON.stringify(x.error))
  return x.value
}
function failure(input: unknown) {
  const result = compileNetworkResult(input)
  if (result.ok) assert.fail('expected an invalid contract')
  return errorSchema.parse(JSON.parse(JSON.stringify(result.error)))
}
const count = ref('Pack', 'count'),
  secret = ref('Pack', 'serial'),
  x = ref('Sled', 'x')
const movement = network(entity('Sled', component('x', 1)), replicate(x, serverOnly()))
const mode = clientInput('Ada', 'take')
const tools = library({
  inventory: defineFeature(z.object({ capacity: z.number().int().positive() }), ({ capacity }) => [
    entity(
      'Pack',
      component('count', capacity),
      component('serial', 882413),
      when(event('take'), increment('count', payload())),
    ),
    replicationContract('carry.pack', 2, replicate(count, mode, visibleTo('Ada')), localOnly(secret)),
  ]),
})
const pack = tools.expand({ version: 1, compose: [tools.use('inventory', { capacity: 8 })] })
const spec = replicationContract(
  'carry.pack',
  2,
  replicate(count, mode, visibleTo('Ada')),
  localOnly(secret),
)

test('Host opt-in is required for a registered plugin. Skipping a field locates the original requirement', () => {
  const input = network(movement, pack)
  assert.deepEqual(input.fields, movement.fields)
  const error = failure(input)
  assert.equal(error.code, 'network.missingReplication')
  assert.deepEqual(error.context, { id: 'carry.pack', version: 2, field: 'Pack.count' })
  assert.deepEqual(error.path, ['contracts', 0, 'fields', 0, 'signal'])
  for (const [format, text] of [
    ['yaml', stringify(input)],
    ['json', JSON.stringify(input, null, 2)],
  ] as const) {
    const src = declarationSource(text, format)
    const item = src.diagnose(error)[0]
    assert.equal(item.match, 'exact')
    assert.match(text.slice(item.start.offset, item.end.offset), /count/)
    const review = reviewSource({ name: 'inventory', format, text })
    if (review.ok) assert.fail()
    assert.deepEqual(review.error, error)
    assert.deepEqual(review.locations[0].start, item.start)
  }
  assert.deepEqual(compileNetwork(movement).ir, movement)
})
test('A widened scope, changed writer or published local value points at both declarations', () => {
  for (const [overrides, code, path, expected] of [
    [[replicate(count, mode)], 'network.contractScope', ['fields', 1, 'policies'], 0],
    [
      [replicate(count, mode, visibleTo('Ada', 'Bo'))],
      'network.contractScope',
      ['fields', 1, 'policies', 0],
      0,
    ],
    [
      [replicate(count, serverOnly(), visibleTo('Ada'))],
      'network.contractAuthority',
      ['fields', 1, 'authority'],
      0,
    ],
    [
      [...replicatedFields(spec), replicate(secret, serverOnly())],
      'network.localOnly',
      ['fields', 2, 'signal'],
      1,
    ],
  ] as const) {
    const input = network(movement, pack, overrides)
    const error = failure(input)
    assert.equal(error.code, code)
    assert.deepEqual(error.path, path)
    assert.equal(error.cause?.code, 'network.contract')
    assert.deepEqual(error.cause?.path.slice(0, 4), ['contracts', 0, 'fields', expected])
    const lines = declarationSource(stringify(input), 'yaml').diagnose(error)
    assert.equal(lines[1].parent, 0)
    assert.ok(lines[0].start.line < lines[1].start.line)
  }
})
test('The contract is data. Two peers see distinct projections through writes, duplicate delivery and reconnect', () => {
  const program = network(movement, pack, replicatedFields(spec))
  const nested = network(program)
  assert.deepEqual(nested, program)
  assert.deepEqual(networkSchema.parse(JSON.parse(JSON.stringify(program))), program)
  const host = compileNetwork(nested).server('session')
  const ada = replica('Ada'),
    bo = replica('Bo')
  const join = () => {
    for (const peer of [ada, bo]) {
      const packet = unwrap(host.join(peer.id))
      assert.doesNotMatch(JSON.stringify(packet), /serial|882413|carry.pack|contracts/)
      if (peer === bo) assert.doesNotMatch(JSON.stringify(packet), /Pack|count|Ada/)
      unwrap(peer.accept(packet))
    }
  }
  join()
  assert.equal(bo.read(count), undefined)
  const request = unwrap(ada.command(count, -1, 6))
  assert.equal(host.receive(bo.id, request).ok, false)
  assert.deepEqual(host.receive(ada.id, request), host.receive(ada.id, request))
  assert.equal(host.read(count), 7)
  for (const peer of [ada, bo]) {
    const packet = unwrap(host.frame(peer.id, peer.cursor))
    if (peer === bo) assert.deepEqual(packet.fields, [])
    unwrap(peer.accept(packet))
  }
  assert.equal(ada.read(count), 7)
  assert.equal(host.read(secret), 882413)
  join()
  assert.equal(ada.read(count), 7)
  assert.equal(bo.read(count), undefined)
  assert.equal(ada.read(secret), undefined)
  host.dispose()
})
test('Order of peers or policies is immaterial. Requested timing and precision must agree', () => {
  const rules = replicationContract(
    'motion',
    3,
    replicate(x, serverOnly(), visibleTo('Bo', 'Ada'), linear(), hz(20), quantize(0.1)),
  )
  const sled = movement.game
  const good = network(
    sled,
    rules,
    replicate(x, serverOnly(), hz(20), linear(), visibleTo('Ada', 'Bo'), quantize(0.1)),
  )
  assert.ok(compileNetworkResult(good).ok)
  for (const fields of [
    replicate(x, serverOnly(), visibleTo('Ada', 'Bo'), hz(10), linear(), quantize(0.1)),
    replicate(x, serverOnly(), visibleTo('Ada', 'Bo'), hz(20), quantize(0.1)),
    replicate(x, serverOnly(), visibleTo('Ada', 'Bo'), hz(20), linear(), quantize(0.01)),
  ])
    assert.equal(failure(network(sled, rules, fields)).code, 'network.contractPolicy')
})
test('Unresolvable fields, conflicts inside a contract or duplicate contracts cannot be hidden by a host', () => {
  for (const [input, code, path] of [
    [
      network(movement, replicationContract('motion', 1, localOnly(count))),
      'network.signal',
      ['contracts', 0, 'fields', 0, 'signal'],
    ],
    [
      network(movement, replicationContract('motion', 1, replicate(x, serverOnly()), localOnly(x))),
      'network.duplicate',
      ['contracts', 0, 'fields', 1, 'signal'],
    ],
    [
      network(movement, pack, spec, replicatedFields(spec)),
      'network.duplicateContract',
      ['contracts', 1, 'id'],
    ],
    [
      network(movement, replicationContract('motion', 1, replicate(x, serverOnly(), hz(20), hz(20)))),
      'network.policy',
      ['contracts', 0, 'fields', 0, 'policies', 1],
    ],
  ] as const) {
    const error = failure(input)
    assert.equal(error.code, code)
    assert.deepEqual(error.path, path)
  }
})
