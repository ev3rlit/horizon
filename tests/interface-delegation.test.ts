import assert from 'node:assert/strict'
import test from 'node:test'
import { createDelegationHost } from '../packages/engine/src/interface/delegation.js'
import type { DelegationPolicy } from '../packages/engine/src/interface/delegation-types.js'

function policy(): DelegationPolicy {
  return {
    publicId: 'execution',
    lineage: 'test',
    grant: 'G',
    owner: 'owner',
    delegate: 'agent',
    actor: 'a',
    generation: 4,
    clock: 'simulation',
    startUs: 0,
    expiresUs: 100,
    throughUs: 200,
    definition: 'supply@1',
    intent: { id: 'I', revision: 3, arguments: { quantity: 1 } },
    rules: 'v1',
    mode: 'scope',
    limits: { coin: 8 },
    requests: 2,
    replacements: 1,
    prerequisites: ['open', 'check'],
    access: {
      owner: { read: true, edit: ['quantity'] },
      agent: { read: true, execute: true, edit: [] },
    },
    validate: (i) => Number(i.arguments.quantity) > 0,
    generate: () => [
      {
        id: 'P',
        step: 'buy',
        replacements: [{ from: 'A', to: 'B' }],
        candidates: ['A', 'B'].map((action) => ({
          action,
          version: 1,
          value: 1,
          target: 'shop',
          effects: ['debit'],
          limits: { coin: 8 },
          requires: ['open', 'check'],
        })),
      },
    ],
    inspect: () => ({
      allowed: true,
      available: true,
      satisfied: false,
      passed: ['open', 'check'],
      timeUs: 1,
      cost: { coin: 6 },
    }),
  }
}
test('P3-B · a replacement cannot erase, reverse or invent a predecessor or change target', () => {
  for (const change of [
    { requires: [] },
    { requires: ['check', 'open'] },
    { requires: ['missing'] },
    { requires: ['buy'] },
    { target: 'other' },
  ]) {
    const spec = policy()
    const generate = spec.generate
    spec.generate = (i) => {
      const plans = generate(i)
      Object.assign(plans[0].candidates[1], change)
      return plans
    }
    assert.throws(() => createDelegationHost(spec))
  }
})
test('P3-B · preconditions must succeed in order and still hold at admission and execution', async () => {
  const spec = policy()
  let passed = ['open']
  const host = createDelegationHost({ ...spec, inspect: (s, i) => ({ ...spec.inspect(s, i), passed }) })
  const r = host.review('owner', 'P')!
  assert.ok(host.approve('owner', r))
  assert.equal(host.check('agent', r, 'check'), false)
  assert.equal(host.submit('agent', 'RA', r), 'rejected')
  passed = ['open', 'check']
  assert.equal(host.check('agent', r, 'check'), false)
  assert.ok(host.check('agent', r, 'open'))
  assert.ok(host.check('agent', r, 'check'))
  passed = []
  assert.equal(host.submit('agent', 'RA', r), 'rejected')
  passed = ['open', 'check']
  assert.equal(host.submit('agent', 'RA', r), 'accepted')
  passed = []
  let applications = 0
  assert.equal(
    await host.commit('agent', 'RA', () => {
      applications++
      return { status: 'applied' }
    }),
    'rejected',
  )
  assert.equal(applications, 0)
  assert.equal(host.read().reserved.coin, 0)
})
test('P3-A · a denied permission cannot revive the old approval. Failed edits do not run the generator', () => {
  const spec = policy()
  let allowed = true
  const host = createDelegationHost({ ...spec, inspect: (s, i) => ({ ...spec.inspect(s, i), allowed }) })
  const r = host.review('owner', 'P')!
  assert.ok(host.approve('owner', r))
  assert.equal(host.edit('owner', { revision: 3, replace: { quantity: -1 } }).ok, false)
  assert.equal(host.generations(), 1)
  for (const key of r.selected.requires) assert.ok(host.check('agent', r, key))
  allowed = false
  assert.equal(host.submit('agent', 'R', r), 'rejected')
  allowed = true
  assert.notEqual(host.submit('agent', 'R', r), 'accepted')
  assert.equal(host.read().requests, 0)
})
test('P3-C · the effective limit is the intersection of goal and grant caps', () => {
  for (const ceiling of [5, 6, 8, 12]) {
    const host = createDelegationHost({ ...policy(), budget: () => ({ coin: ceiling }) })
    const r = host.review('owner', 'P')!
    assert.ok(host.approve('owner', r))
    for (const key of r.selected.requires) assert.ok(host.check('agent', r, key))
    assert.equal(host.submit('agent', 'R', r), ceiling < 6 ? 'rejected' : 'accepted')
  }
})
test('P3-D · restored unsubmitted plans need a new review. A later transfer cannot revive old rights', () => {
  const host = createDelegationHost(policy())
  const r = host.review('owner', 'P')!
  assert.ok(host.approve('owner', r))
  const next = createDelegationHost(policy(), JSON.parse(JSON.stringify(host.read())))
  assert.equal(next.submit('agent', 'R', r), 'conflict')
  assert.equal(next.read().plans[0].approved, false)
  const second = next.review('owner', 'P')!
  assert.ok(next.approve('owner', second))
  const latest = createDelegationHost(policy(), next.read())
  assert.equal(latest.read().generation, 3)
  assert.equal(latest.submit('agent', 'R', second), 'conflict')
  assert.equal(latest.read().requests, 0)
})
test('P3-D · read permissions rebind separately. A loss of execution cancels outstanding requests permanently', () => {
  const host = createDelegationHost(policy())
  const r = host.review('owner', 'P')!
  assert.equal(host.submit('agent', 'R', r), 'denied')
  assert.ok(host.approve('owner', r))
  for (const key of r.selected.requires) assert.ok(host.check('agent', r, key))
  assert.equal(host.submit('agent', 'R', r), 'accepted')
  const changed = policy()
  changed.access.agent.read = false
  const limited = createDelegationHost(changed, host.read())
  assert.equal(limited.intent('agent'), undefined)
  assert.equal(limited.read().reserved.coin, 6)
  changed.access.agent.execute = false
  const revoked = createDelegationHost(changed, limited.read())
  assert.equal(revoked.read().reserved.coin, 0)
  assert.equal(revoked.read().orders[0].status, 'cancelled')
  const restored = createDelegationHost(policy(), revoked.read())
  assert.equal(restored.resume('owner', 'R'), false)
  assert.equal(restored.read().requests, 1)
})
