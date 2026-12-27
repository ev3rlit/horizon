import { atLeast, ref } from '../../packages/engine/src/composition/index.js'
import {
  compileInterface,
  createApprovalHost,
  judgeGoal,
  combineVerdicts,
  type PlanBinding,
  type GoalSample,
} from 'everlight-engine/interface'
import { Screen } from '../../packages/engine/src/ui/index.js'
import type { Packet, Receipt, Replica } from '../../packages/engine/src/network/index.js'
import { items, openCounter, outcome, shopPlan, value, type ShopOptions } from './shop-network.js'

export const stockGoal = 2
const condition = value(shopPlan.game.predicate('Counter', atLeast(items, stockGoal)))
export const shopInterface = {
  target: 'Counter',
  clock: 'shop',
  fields: {
    stock: { meaning: 'available', unit: 'item' },
    cash: { meaning: 'balance', unit: 'coin' },
    items: { meaning: 'owned', unit: 'item' },
  },
  actions: { buy: { min: 1, max: 3, effects: ['debit', 'transfer'] } },
  goal: { id: 'stockUp', fields: condition.reads.map((key) => key.split('.')[1]) },
}
const plan = compileInterface(shopInterface)

function deliveryStatus(receipt?: Receipt): 'unconfirmed' | 'none' | 'delivered' | 'failed' {
  if (!receipt || outcome(receipt) === 'unknown') return 'unconfirmed'
  if (outcome(receipt) === 'rejected') return 'none'
  return receipt.result.ok ? 'delivered' : 'failed'
}

/** Judge quantity independently from the gross cost and number of orders in this intent. */
export function judgePurchase(
  samples: readonly GoalSample[],
  requests: number,
  coins: number | 'awaiting' | 'lost',
  closed = false,
) {
  if (!Number.isSafeInteger(requests) || requests < 0) throw new RangeError('shop.requests')
  if (coins !== 'awaiting' && coins !== 'lost' && (!Number.isSafeInteger(coins) || coins < 0))
    throw new RangeError('shop.coin')
  const goal = judgeGoal('reach', samples, 1_000_000, closed)
  const orders = requests <= 1 ? 'met' : 'missed'
  const cost =
    coins === 'awaiting' ? 'pending' : coins === 'lost' ? 'unknown' : coins <= 8 ? 'met' : 'missed'
  return { goal, orders, cost, verdict: combineVerdicts([goal, orders, cost]) }
}

/** Open the trusted shop host. Only its viewer projections go to authenticated clients. */
export function openShop(options: ShopOptions = {}) {
  const counter = openCounter(options)
  const { host, ada, bo, outputs } = counter
  let commit = 0
  const updates = new Map<() => void, () => void>()

  function transact(quantity: number) {
    const before = counter.state()
    const emitted = outputs.length
    const order = counter.order(quantity)
    const after = counter.state()
    const debit = before.cash - after.cash
    if (after.items !== before.items) commit++
    return {
      ...order,
      commit,
      atUs: host.tick,
      effects: {
        'cash.debit': debit,
        'items.add': after.items - before.items,
        'stock.remove': before.stock - after.stock,
        'supplied.emit': outputs.length - emitted,
      },
    }
  }

  // The server owns the predicate. Network packet cursors never serve as commit numbers.
  function bind(
    client: () => Replica,
    revision: () => number,
    act: (id: string, quantity: number) => boolean,
  ) {
    return plan.open({
      reads: condition.reads,
      run: host.session,
      generation: 4,
      stamp: () => ({ commit, timeUs: host.tick }),
      read: (key) => host.read(ref('Counter', key)),
      condition: () => value(condition.evaluate(host)),
      access: () => {
        const current = client()
        return {
          subject: current.id,
          revision: revision(),
          fields: Object.keys(shopInterface.fields).filter(
            (key) => current.read(ref('Counter', key)) !== undefined,
          ),
          actions: current.actions().map((action) => action.id),
        }
      },
      act,
    })
  }

  const notify = () => {
    proposal?.refresh()
    for (const refresh of updates.keys()) refresh()
  }

  // Re-authentication invalidates frames captured by the old connection, even after switching back.
  function viewer(initial: 'Ada' | 'Bo') {
    let active = initial === 'Ada' ? ada : bo
    let revision = 0
    let last: ReturnType<typeof transact> | undefined
    const port = bind(
      () => active,
      () => revision,
      (_id, quantity) => {
        if (active !== ada) return false
        last = transact(quantity)
        return true
      },
    )
    const refresh = () => port.refresh()
    updates.set(refresh, port.close)
    function purchase(input: string, quantity: number) {
      if (!port.invoke(input, 'buy', quantity)) return { accepted: false } as const
      const { receipt, commit, atUs } = last!
      const result = {
        accepted: true,
        commit,
        atUs,
        status: outcome(receipt),
        delivery: deliveryStatus(receipt),
        ...(receipt && !receipt.result.ok && outcome(receipt) === 'rejected'
          ? { reason: receipt.result.error.code }
          : {}),
      } as const
      notify()
      return result
    }
    function buyResult(input: string, quantity: number) {
      const result = purchase(input, quantity)
      if (!result.accepted) return result
      const { accepted, status, delivery } = result
      return { accepted, status, delivery }
    }
    return {
      // The trusted owner can audit the receipt. Project only public fields to the client.
      lastOrder: () => last,
      purchase,
      client: {
        observe: port.observe,
        subscribe: port.subscribe,
        buyResult,
        /** True means the input reached the server. Read buyResult for application and delivery. */
        buy(input: string, quantity: number) {
          return buyResult(input, quantity).accepted
        },
      },
      authenticate(peer: 'Ada' | 'Bo') {
        active = peer === 'Ada' ? ada : bo
        revision++
        refresh()
      },
      frame() {
        const epoch = revision
        const frame: Packet = value(host.frame(active.id))
        return () => {
          if (epoch !== revision || !updates.has(refresh)) return false
          const result = active.accept(frame)
          if (!result.ok || !result.value.applied) return false
          refresh()
          return true
        }
      },
      close() {
        updates.delete(refresh)
        port.close()
      },
    }
  }

  // An intent is allocated only for a delegated order. Raw v1 commands stay available independently.
  function stockUp() {
    const reviewed: PlanBinding = {
      scope: host.session,
      intent: 'I7',
      revision: 3,
      definition: 'stockUp@1',
      clock: 'shop',
      plan: 'P2',
      planRevision: 1,
      generation: 4,
      delegate: 'helper',
      actor: 'Ada',
      target: 'Counter',
      step: 'S1',
      action: 'buy',
      version: 1,
      value: 2,
      effects: ['cash.debit', 'stock.remove', 'items.add', 'supplied.emit'],
    }
    const current = structuredClone(reviewed)
    const start = host.tick
    let transaction: ReturnType<typeof transact> | undefined
    let receipt: Receipt | undefined
    let expired = false
    let sealed = false
    const owner = bind(
      () => ada,
      () => 0,
      (_id, n) => {
        transaction = transact(n)
        receipt = transaction.receipt
        return true
      },
    )
    const samples: GoalSample[] = []
    const unsubscribe = owner.subscribe((snapshot) => {
      const relative = {
        commit: snapshot.commit,
        timeUs: snapshot.timeUs - start,
        condition: snapshot.condition,
      }
      if (!sealed && samples.at(-1)?.commit !== relative.commit) samples.push(relative)
    })

    const approval = createApprovalHost({
      owner: 'Ada',
      binding: reviewed,
      limits: { coin: 8 },
      expiresUs: 900_000,
      inspect: () => ({
        binding: current,
        allowed: ada.actions().some((a) => a.id === reviewed.action),
        satisfied: owner.observe().condition !== false,
        cost: { coin: counter.unitPrice() * current.value },
        timeUs: host.tick,
      }),
    })

    function execute(principal: string, request: string) {
      if (principal !== reviewed.delegate) return
      const prior = commit
      const result = approval.commit(request, () => {
        const accepted = owner.invoke(request, reviewed.action, reviewed.value)
        return { status: accepted ? outcome(receipt) : 'rejected' }
      })
      if (prior !== commit) notify()
      return result
    }

    // The helper receives only its own status. The host, not the helper, holds Ada's original write.
    function confirm(principal: string, request: string) {
      if (
        principal !== reviewed.delegate ||
        current.delegate !== principal ||
        !ada.online ||
        !transaction ||
        request !== approval.read().request
      )
        return
      const answer = counter.confirm(transaction.write)
      if (typeof answer === 'string') {
        if (answer === 'network.expired') expired = true
        return answer
      }
      receipt = answer
      const status = outcome(answer)
      if (status !== 'unknown') approval.settle(request, status)
      return status
    }

    function report() {
      const ledger = approval.read()
      const observation = owner.observe()
      const coin = ledger.status === 'unknown' ? (expired ? 'lost' : 'awaiting') : ledger.spent.coin
      const evaluation = judgePurchase(
        samples,
        ledger.requests,
        coin,
        sealed || host.tick > start + 1_000_000,
      )
      return {
        ledger,
        observation,
        evidence: samples.map((sample) => ({ ...sample })),
        evaluation,
        delivery: deliveryStatus(receipt),
        receipt,
        result: receipt &&
          transaction && {
            status: outcome(receipt),
            commit: transaction.commit,
            atUs: transaction.atUs,
            effects: { ...transaction.effects },
          },
        request: ledger.request
          ? {
              id: ledger.request,
              caller: reviewed.delegate,
              step: reviewed.step,
              revision: reviewed.revision,
              plan: reviewed.plan,
            }
          : undefined,
      }
    }

    return {
      approval: {
        approve: approval.approve,
        read: approval.read,
        cancel: approval.cancel,
        revoke: approval.revoke,
      },
      current,
      report,
      execute,
      confirm,
      refresh: owner.refresh,
      expired: () => expired,
      seal() {
        if (host.tick < start + 1_000_000) throw new Error('Goal window still open')
        sealed = true
      },
      submit: (principal: string, id: string, binding: PlanBinding = reviewed) =>
        approval.submit(principal, id, binding),
      // Replay the original envelope only. A different body must reach Network's conflict check.
      retry(quantity?: number) {
        if (!transaction) throw new Error('No original request')
        const { write } = transaction
        return host.receive(ada.id, quantity === undefined ? write : { ...write, value: quantity })
      },
      stats: () => ({ ...owner.stats(), records: samples.length }),
      close() {
        unsubscribe()
        owner.close()
      },
    }
  }

  function change(event: 'reprice' | 'emptyStock' | 'gift', amount: number) {
    if (!Number.isSafeInteger(amount) || amount < 0) throw new RangeError('shop.amount')
    value(host.send(event, amount, 'Counter'))
    commit++
    notify()
  }

  let proposal: ReturnType<typeof stockUp> | undefined
  const propose = () => (proposal ??= stockUp())
  return {
    stamp: () => ({ run: host.session, generation: 4, commit, timeUs: host.tick }),
    counter: {
      state: counter.state,
      poll: counter.poll,
      get outputs() {
        return [...outputs]
      },
      get epoch() {
        return ada.epoch
      },
      reconnect() {
        value(host.leave(ada.id))
        ada.disconnect()
        counter.join()
        notify()
      },
    },
    viewer,
    propose,
    change,
    close() {
      proposal?.close()
      for (const close of updates.values()) close()
      updates.clear()
      counter.close()
    },
  }
}

/** Bind the trusted owner's approval control to the one reviewed step. */
export function approvalScreen(order: ReturnType<ReturnType<typeof openShop>['propose']>) {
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
          label: '도우미에게 2개 구매 위임 · 1회, 최대 8코인',
          command: 'approve',
          children: [],
        },
      ],
    },
  ])
  return screen
}

function buyOnce(options?: ShopOptions) {
  const shop = openShop(options)
  return { shop, order: approveOrder(shop), close: shop.close }
}

/** Start the same approved step from the example's real button on an existing shop. */
export function approveOrder(shop: ReturnType<typeof openShop>) {
  const order = shop.propose()
  approvalScreen(order).press('approveOrder')
  const { request } = order.approval.read()
  if (request) order.execute('helper', request)
  return order
}

/** Read a single committed order repeatedly without issuing any new command. */
export function probeShop() {
  const { order, close } = buyOnce()
  return { read: order.report, stats: order.stats, close }
}

/** Follow the UI request through an assistant handoff and two full snapshots. */
export function demoShop() {
  const { shop, order, close } = buyOnce()
  try {
    const { counter } = shop
    const initial = order.report()
    const delayed = counter.poll(20_000)
    const confirmed = initial.request && order.confirm('helper', initial.request.id)
    const fresh = counter.poll(50_000)
    return { initial, delayed, confirmed, fresh, state: counter.state(), outputs: counter.outputs }
  } finally {
    close()
  }
}
