import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { hrtime } from 'node:process'
import { protocol } from './protocol.mjs'

// Compare only public data across the JSON boundary. Within a run all eight reads must
// also agree before serialization, including any fields that JSON would omit.
const data = (value) => JSON.parse(JSON.stringify(value))
const elapsed = (start) => Number(hrtime.bigint() - start)

async function recovery() {
  const { compileScout } = await import('../../examples/interface-intent/scout.ts')
  const plan = compileScout()
  return () => {
    const scout = plan.open('probe')
    const approval = scout.propose('potion')
    assert.ok(approval.approve('Ada'))
    assert.equal(approval.submit('Helper', 'heal-1').status, 'accepted')
    return {
      apply: () => approval.commit('heal-1'),
      read: scout.port.observe,
      stats: () => ({ ...scout.port.stats(), records: scout.history.length }),
      close: scout.close,
      check(read, expected) {
        assert.deepEqual(data(read), { ...expected.immediate, run: 'probe' })
        assert.deepEqual(scout.history[1], read)
        assert.deepEqual(
          scout.history.map(({ commit, timeUs, condition }) => ({ commit, timeUs, condition })),
          expected.evidence.slice(0, 2),
        )
        assert.deepEqual(data(scout.receipts), [expected.command])
        assert.deepEqual(approval.read(), expected.plan)
        return []
      },
    }
  }
}

async function purchase() {
  const { openShop } = await import('../../examples/interface-intent/shop.ts')
  const { Screen } = await import('../../packages/engine/src/ui/index.ts')
  return () => {
    const shop = openShop()
    const order = shop.propose()
    const screen = new Screen({
      command(id) {
        if (id === 'approve' && order.approval.approve('Ada')) order.submit('helper', 'R1')
      },
    })
    screen.commit([
      {
        kind: 'panel',
        id: 'shop',
        children: [
          {
            kind: 'button',
            id: 'approveOrder',
            command: 'approve',
            label: '도우미에게 2개 구매 위임 · 1회, 최대 8코인',
            children: [],
          },
        ],
      },
    ])
    screen.press('approveOrder')
    const accepted = order.approval.read()
    assert.equal(accepted.status, 'accepted')
    assert.equal(accepted.request, 'R1')
    return {
      apply: () => order.execute('helper', accepted.request),
      read: order.report,
      stats: order.stats,
      close: shop.close,
      check(read, expected) {
        assert.deepEqual(data(read), expected.initial)
        const { counter } = shop
        assert.deepEqual(counter.state(), expected.state)
        // This is a separate network control. No ninth report or additional order.
        const start = hrtime.bigint()
        const delayed = counter.poll(20_000)
        const polled = hrtime.bigint()
        const confirmed = order.confirm('helper', accepted.request)
        const replied = hrtime.bigint()
        const fresh = counter.poll(50_000)
        const end = hrtime.bigint()
        assert.deepEqual(delayed, expected.delayed)
        assert.equal(confirmed, expected.confirmed)
        assert.deepEqual(fresh, expected.fresh)
        assert.deepEqual(order.approval.read(), expected.initial.ledger)
        assert.deepEqual(counter.state(), expected.state)
        assert.deepEqual(counter.outputs, expected.outputs)
        return [polled - start, replied - polled, end - replied, end - start].map(Number)
      },
    }
  }
}

// Both optional-feature-off controls use the very same domain adapters and inputs.
// Time the command through receipt only, excluding reset, state checks and disposal.
async function direct(input, root, expected) {
  const dir = resolve(root, 'control/examples/interface-intent')
  if (input === 'recovery') {
    const { compileRecovery, hp } = await import(dir + '/scout-domain.ts')
    const { world, satisfied } = compileRecovery()
    return () => {
      const reset = hrtime.bigint()
      const { run, act } = world.create()
      try {
        const start = hrtime.bigint()
        const result = act('potion')
        const ns = elapsed(start)
        assert.deepEqual(data(result), expected[1].command)
        assert.equal(run.read(hp), expected[1].immediate.hp)
        assert.equal(satisfied(run), expected[1].immediate.satisfied)
        return [ns, Number(start - reset)]
      } finally {
        run.dispose()
      }
    }
  }
  const { openCounter } = await import(dir + '/shop-network.ts')
  return () => {
    const reset = hrtime.bigint()
    const counter = openCounter()
    try {
      const start = hrtime.bigint()
      const { receipt } = counter.order(2)
      const ns = elapsed(start)
      assert.deepEqual(data(receipt), expected.receipt)
      assert.deepEqual(counter.state(), expected.state)
      assert.deepEqual(counter.outputs, expected.outputs)
      return [ns, Number(start - reset)]
    } finally {
      counter.close()
    }
  }
}

export async function fixtures(input, tmp, context) {
  const open = await (input === 'recovery' ? recovery() : purchase())
  const before = await direct(input, tmp + '/before', context.direct[input])
  const off = await direct(input, tmp + '/off', context.direct[input])
  return { open, before, off, expected: context.demo[input] }
}

export function sample(index, { open, before, off, expected }) {
  const results = new Array(protocol.reads)
  const start = hrtime.bigint()
  const session = open()
  try {
    const begin = hrtime.bigint()
    const ledger = session.apply()
    const committed = hrtime.bigint()
    const first = session.stats()
    const reading = hrtime.bigint()
    for (let i = 0; i < results.length; i++) results[i] = session.read()
    const end = hrtime.bigint()
    const last = session.stats()
    assert.deepEqual(ledger, expected.plan ?? expected.initial.ledger)
    for (const value of results) assert.deepEqual(value, results[0])
    const observation = results[0].observation ?? results[0]
    assert.equal(first.evaluatedCommit, observation.commit)
    assert.equal(last.evaluatedCommit, observation.commit)
    assert.equal(first.records, last.records)
    assert.equal(first.inputs, last.inputs)
    assert.equal(last.deliveryFailures, 0)
    assert.equal(last.evaluations - first.evaluations, last.commitEvaluations - first.commitEvaluations)
    const control = session.check(results[0], expected)
    assert.deepEqual(session.stats(), last)
    // Reverse the order on alternating samples to balance the two builds.
    const [oldBuild, newBuild] = index % 2 === 0 ? [before(), off()] : [off(), before()].reverse()
    return [
      index,
      observation.commit,
      results.length,
      first.commitEvaluations,
      last.commitEvaluations,
      last.records,
      last.inputs,
      Number(begin - start),
      Number(end - begin),
      Number(committed - begin),
      Number(end - reading),
      oldBuild[0],
      newBuild[0],
      oldBuild[1],
      newBuild[1],
      ...control,
    ]
  } finally {
    session.close()
  }
}
