import assert from 'node:assert/strict'
import test from 'node:test'
import { compileDomain } from '../packages/engine/src/domains'
import {
  createApprovalHost,
  editIntentArguments,
  type PlanBinding,
} from '../packages/engine/src/interface/approval'
import { cash, items, stock, trading } from './network-counter'

const domain = compileDomain(trading)
const original: PlanBinding = {
  intent: 'I7',
  revision: 3,
  definition: 'stockUp@1',
  plan: 'P2',
  planRevision: 1,
  step: 'S1',
  scope: 'Shop',
  generation: 4,
  clock: 'shop',
  delegate: 'helper',
  actor: 'Ada',
  target: 'Counter',
  action: 'buy',
  value: 2,
  version: 1,
  effects: ['cash.debit', 'stock.remove', 'items.add', 'supplied.emit'],
}

function order() {
  const binding = structuredClone(original)
  const current = { binding, allowed: true, satisfied: false, timeUs: 0, cost: { coin: 8 } }
  const policy = {
    owner: 'Ada',
    binding,
    limits: { coin: 8 },
    expiresUs: 900000,
    inspect: () => current,
  }
  const host = createApprovalHost(policy)
  const session = domain.create()
  let outputs = 0
  const submit = (request: string) => host.submit('helper', request, binding)
  const execute = (request: string) =>
    host.commit(request, () => {
      const result = session.act(binding.action, binding.value)
      if (!result.ok) return { status: 'rejected' }
      outputs += result.value.outputs.length
      return { status: 'applied' }
    })
  return { host, submit, execute, current, binding, policy, session, outputs: () => outputs }
}

const changes: Record<string, (fixture: ReturnType<typeof order>) => void> = {
  stop: ({ host }) => host.cancel('Ada'),
  permissions: ({ current }) => {
    current.allowed = false
  },
  expiry: ({ current }) => {
    current.timeUs = 900000
  },
  cost: ({ current }) => {
    current.cost.coin = 10
  },
  satisfied: ({ current }) => {
    current.satisfied = true
  },
  intent: ({ binding }) => {
    binding.revision++
  },
  generation: ({ binding }) => {
    binding.generation++
  },
  plan: ({ binding }) => {
    binding.planRevision++
  },
  quantity: ({ binding }) => {
    binding.value = 1
  },
  delegate: ({ binding }) => {
    binding.delegate = 'other'
  },
  target: ({ binding }) => {
    binding.target = 'other'
  },
  effects: ({ binding }) => {
    binding.effects = [...binding.effects, 'extra']
  },
}

test('P1-G/H · both arrival orders and both commit orders for each of 12 changes, plus reservation', async () => {
  let count = 0
  for (const [field, change] of Object.entries(changes)) {
    for (const [first, second] of [
      ['R1', 'R2'],
      ['R2', 'R1'],
    ]) {
      for (const applyFirst of [false, true]) {
        const fixture = order()
        const { host, submit, execute, session, outputs } = fixture
        assert.equal(host.approve('Ada'), true)
        if (applyFirst) {
          assert.equal(submit(first).status, 'accepted')
          assert.equal(execute(first).status, 'applied')
          change(fixture)
          assert.equal(submit(second).status, 'conflict')
        } else {
          // Independent producers enqueue both submissions in the same turn.
          const results = await Promise.all(
            [first, second].map((id) => Promise.resolve().then(() => submit(id))),
          )
          assert.deepEqual(
            results.map((r) => r.status),
            ['accepted', 'conflict'],
          )
          change(fixture)
        }
        execute(first)
        execute(first)
        const result = host.read()
        const applied = Number(applyFirst)
        const message = [field, first, applyFirst].join('/')
        assert.deepEqual(
          [result.request, result.requests, result.revision, result.spent.coin, result.reserved.coin],
          [first, 1, 3, 8 * applied, 0],
          message,
        )
        assert.deepEqual(
          [session.run.read(items), session.run.read(cash), session.run.read(stock), outputs()],
          [2 * applied, 20 - 8 * applied, 8 - 2 * applied, applied],
          message,
        )
        count++
      }
    }
  }
  assert.equal(count, 48)
  const { host, submit } = order()
  host.approve('Ada')
  submit('R1')
  submit('R2')
  assert.deepEqual(host.read(), {
    status: 'accepted',
    request: 'R1',
    revision: 3,
    requests: 1,
    reserved: { coin: 8 },
    spent: { coin: 0 },
  })
})

test('P1-G · approval stays with the owner, its execution is single-use, and replay checks the full body', () => {
  const { host, submit, execute, binding, policy } = order()
  assert.equal(host.approve('helper'), false)
  assert.equal(submit('R1').status, 'conflict')
  assert.equal(host.approve('Ada'), true)
  assert.equal(host.approve('Ada'), false)
  assert.equal(host.submit('other', 'R1', binding).status, 'conflict')
  assert.equal(host.cancel('other'), false)
  assert.equal(host.revoke('other'), false)
  policy.limits.coin = 0
  const first = submit('R1')
  assert.equal(first.status, 'accepted')
  assert.deepEqual(host.submit('helper', 'R1', JSON.parse(JSON.stringify(binding))), first)
  assert.equal(host.submit('helper', 'R1', { ...binding, value: 1 }).status, 'conflict')
  assert.equal(execute('R2').status, 'conflict')
  const outcome = execute('R1')
  assert.equal(outcome.status, 'applied')
  assert.deepEqual(submit('R1'), outcome)
  assert.equal(host.cancel('Ada'), false)
  assert.equal(host.revoke('Ada'), false)
  assert.deepEqual(host.read().spent, { coin: 8 })
})

test('P1-G · revoked and rejected requests count once but do not spend', () => {
  for (const revoke of [true, false]) {
    const { host, submit, execute, outputs, session } = order()
    host.approve('Ada')
    submit('R1')
    if (revoke) assert.equal(host.revoke('Ada'), true)
    else assert.equal(session.act('remove').ok, true)
    const result = execute('R1')
    assert.equal(result.status, revoke ? 'cancelled' : 'rejected')
    assert.equal(result.requests, 1)
    assert.equal(result.reserved.coin + result.spent.coin + outputs(), 0)
    assert.equal(submit('R2').status, 'conflict')
  }
})

test('P1-G/H · uncertain effects keep their reservation and reconcile once, even after an edit', () => {
  for (const outcome of ['applied', 'rejected'] as const) {
    const { host, submit, execute, binding } = order()
    host.approve('Ada')
    submit('R1')
    let observed: string | undefined
    const pending = host.commit('R1', () => {
      observed = execute('R1').status
      if (outcome === 'applied') throw new Error('lost acknowledgement')
      return { status: 'unknown' }
    })
    assert.equal(observed, 'conflict')
    assert.equal(pending.status, 'unknown')
    assert.equal(pending.reserved.coin, 8)
    assert.equal(host.cancel('Ada'), false)
    assert.equal(submit('R2').status, 'conflict')
    assert.equal(execute('R1').status, 'unknown')
    binding.revision++
    assert.equal(host.settle('R2', outcome).status, 'conflict')
    assert.deepEqual(host.read(), pending)
    const final = host.settle('R1', outcome)
    assert.equal(final.revision, 3)
    assert.equal(final.spent.coin, outcome === 'applied' ? 8 : 0)
    assert.equal(final.reserved.coin, 0)
    assert.deepEqual(host.settle('R1', 'applied'), final)
  }
})

test('P1-H · reject invalid or unapproved cost and time before admission, and hold the original cap', () => {
  for (const cost of [{ coin: 9 }, { coin: -1 }, { coin: NaN }, { coin: 8, extra: 1 }]) {
    const { host, current, submit } = order()
    host.approve('Ada')
    current.cost = cost
    assert.equal(submit('R1').status, 'rejected')
    assert.equal(host.read().requests, 0)
  }
  const { host, current, submit, execute } = order()
  host.approve('Ada')
  current.timeUs = 900000
  assert.equal(submit('R1').status, 'rejected')
  current.timeUs = 899999
  current.cost.coin = 6
  assert.equal(submit('R1').reserved.coin, 6)
  current.cost.coin = 8
  assert.equal(execute('R1').status, 'rejected')
})

test('P1-H · edit authorized region and budget together, rejecting stale writes and stale execution', () => {
  const source = { revision: 3, arguments: { targetRegion: 'west-coast', entityBudget: 10000 } }
  const paths = ['targetRegion', 'entityBudget']
  const change = { revision: 3, replace: { targetRegion: 'east-coast', entityBudget: 8000 } }
  const { host, submit, binding, execute } = order()
  host.approve('Ada')
  submit('R1')
  const edited = editIntentArguments(source, change, paths)
  assert.ok(edited.ok)
  assert.deepEqual(edited.value, { revision: 4, arguments: change.replace })
  binding.revision = edited.value.revision
  assert.equal(execute('R1').status, 'rejected')
  const stale = editIntentArguments(edited.value, { ...change, replace: source.arguments }, paths)
  assert.ok(!stale.ok)
  assert.equal(stale.error.code, 'intent.conflict')
  assert.equal(editIntentArguments(source, change, ['targetRegion']).ok, false)
  assert.equal(
    editIntentArguments(source, { revision: 3, replace: { entityBudget: '8000' } }, paths).ok,
    false,
  )
  assert.equal(source.arguments.targetRegion, 'west-coast')
  assert.equal(source.arguments.entityBudget, 10000)
})

test('P1-G · missing or unreadable owner evidence fails closed before admission and before writing', () => {
  const invalidSamples: unknown[] = [
    null,
    {
      get allowed() {
        throw Error('read failed')
      },
    },
  ]
  for (const bad of invalidSamples) {
    const { binding, policy, current } = order()
    let available = false
    const host = createApprovalHost({
      ...policy,
      inspect: () => (available ? current : (bad as typeof current)),
    })
    assert.equal(host.approve('Ada'), true)
    assert.equal(host.submit('helper', 'R1', binding).status, 'rejected')
    assert.equal(host.read().requests, 0)
    available = true
    assert.equal(host.submit('helper', 'R1', binding).status, 'accepted')
    available = false
    let writes = 0
    const result = host.commit('R1', () => {
      writes++
      return { status: 'applied' }
    })
    assert.equal(writes, 0)
    assert.equal(result.status, 'rejected')
    assert.equal(result.requests, 1)
    assert.equal(result.reserved.coin + result.spent.coin, 0)
  }
})
