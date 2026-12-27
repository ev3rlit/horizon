import { ref } from '../../packages/engine/src/composition/index.js'
import { actionSchema, remote, replica, type Room } from '../../packages/engine/src/network/index.js'
import type { SaveStore } from '../../packages/engine/src/persistence/index.js'
import {
  openDelegationRoom,
  type DelegationHost,
  type DelegationRoom,
  type DelegationReview,
  type DelegationOutcome,
} from 'everlight-engine/interface'
import { shopGrant } from './shop-grant.js'
import { cash, items, outcome, shopPlan, stock, value } from './shop-network.js'

const price = ref('Counter', 'unitPrice')
// This example owns one market slot per store. Another local handle taking
// ownership can retire its predecessor's displays immediately. Independent
// stores/processes discover takeover at the next checked read or write.
const markets = new WeakMap<SaveStore, { generation: number; retire(): void }>()

type Projection = {
  stage(
    host: Pick<DelegationHost, 'read' | 'order' | 'intent'>,
    room: Pick<Room, 'read' | 'revision' | 'tick'>,
  ): () => void
  clear(): void
}

function observeMarket(store: SaveStore, room: DelegationRoom) {
  const { generation } = room
  const views = new Set<Projection>()
  let retired = false
  function discard(view: Projection) {
    if (!views.delete(view)) return
    try {
      view.clear()
    } catch {
      // A broken view cannot block revocation on another one.
    }
  }
  function retire() {
    retired = true
    if (markets.get(store)?.retire === retire) markets.delete(store)
    for (const view of [...views]) discard(view)
  }
  const prior = markets.get(store)
  if (prior && prior.generation >= generation) retire()
  else {
    markets.set(store, { generation, retire })
    prior?.retire()
  }
  function watch(view: Projection) {
    if (retired) throw Error('interface.stale')
    views.add(view)
    return () => views.delete(view)
  }
  const owner: DelegationRoom = {
    generation,
    async read() {
      const result = await room.read()
      if (!result.ok) retire()
      return result
    },
    async transact<T>(basis: number, operation: (host: DelegationHost, room: Room) => T | Promise<T>) {
      const updates = new Map<Projection, () => void>()
      const result = await room.transact(basis, async (host, candidate) => {
        const output = await operation(host, candidate)
        // Capture data in the same owner turn. Never publish a speculative
        // change or let a failed projection turn a real purchase into a retry.
        for (const view of [...views]) {
          if (!views.has(view)) continue
          try {
            updates.set(view, view.stage(host, candidate))
          } catch {
            updates.set(view, () => discard(view))
          }
        }
        return output
      })
      if (!result.ok && basis === generation) retire()
      if (result.ok) {
        for (const [view, publish] of updates) {
          if (!views.has(view)) continue
          try {
            publish()
          } catch {
            discard(view)
          }
        }
      }
      return result
    },
    close() {
      retire()
      return room.close()
    },
  }
  return { owner: Object.freeze(owner), watch }
}

const balances = (room: Pick<Room, 'read'>) => ({
  cash: room.read(cash),
  stock: room.read(stock),
  items: room.read(items),
})
async function connect(room: Room) {
  const ada = replica('Ada')
  const link = remote(ada, (message) => room.exchange(ada.id, message))
  value(await link.join())
  return { ada, link }
}

/** Bind the real shop command, its debit and the supplied output to one durable request.
 * Only the example's trusted owner receives these operations and the private archive. */
export async function openDelegatedShop(
  store: SaveStore,
  options: {
    resume?: boolean
    race?: boolean
    scope?: boolean
    lineage?: string
  } = {},
) {
  const opened = value(
    await openDelegationRoom(
      {
        store,
        network: shopPlan,
        slot: 'market',
        seed: 7,
        debit(before, after) {
          const balance = (snapshot: typeof before) => {
            const game = shopPlan.game.restore(snapshot)
            try {
              return game.read(cash)
            } finally {
              game.dispose()
            }
          }
          return { coin: balance(before) - balance(after) }
        },
        // Only a purchase can debit this account. Use the balance as a
        // cross-check, never as a substitute for a missing receipt.
        verify(room, { orders }) {
          if (orders.some((o) => o.status === 'unknown')) return true
          const debited = orders.reduce((sum, o) => sum + (o.evidence?.cost.coin ?? 0), 0)
          return room.read(cash) === 20 - debited
        },
        policy: (room) =>
          shopGrant((step, intent) => {
            const coin = room.read(price) * step.value
            return {
              allowed:
                shopPlan.ir.grants?.some((g) => g.peer === 'Ada' && g.action === step.action) === true,
              available: room.read(stock) >= step.value && room.read(cash) >= coin,
              satisfied: room.read(items) >= Number(intent.arguments.quantity),
              timeUs: room.tick,
              cost: { coin },
            }
          }, options),
      },
      options.resume,
    ),
  )
  const { owner, watch } = observeMarket(store, opened)
  const { generation, close } = owner
  async function run<T>(operation: (host: DelegationHost, room: Room) => T | Promise<T>) {
    return value(await owner.transact(generation, operation))
  }
  async function read() {
    const archive = value(await owner.read())
    const simulation = shopPlan.game.restore(archive.room.snapshot)
    try {
      return {
        ...archive,
        ...balances(simulation),
        outputs: archive.room.outbox.map((o) => o.output.value),
      }
    } finally {
      simulation.dispose()
    }
  }
  const approve = (plan = 'P2') =>
    run((host) => {
      const review = host.review('Ada', plan)
      if (!review || !host.approve('Ada', review)) throw Error('shop.review')
      return review
    })
  const submit = (review: DelegationReview, id = 'R1') =>
    run((host) => host.submit('helper', id, review))
  const commit = (id = 'R1', loseReply = false) =>
    run((host, room) =>
      host.commit('helper', id, async (order, cost): Promise<DelegationOutcome> => {
        const { action, value: quantity } = order.review.selected
        const { ada, link } = await connect(room)
        const before = balances(room)
        const count = room.outbox().length
        const message = value(ada.act(action, quantity))
        const receipt = value(await link.send(message))
        const state = outcome(receipt)
        if (state === 'unknown') return { status: state }
        const after = balances(room)
        const applied = state === 'applied'
        const output = room.outbox()[count]
        const coin = before.cash - after.cash
        const delta = applied ? quantity : 0
        if (
          coin !== (applied ? cost.coin : 0) ||
          before.stock - after.stock !== delta ||
          after.items - before.items !== delta ||
          room.outbox().length !== count + Number(applied) ||
          (applied &&
            (output.revision !== room.revision ||
              output.output.name !== 'supplied' ||
              output.output.value !== delta))
        )
          throw Error('shop.effects')
        return {
          status: loseReply ? 'pending' : state,
          evidence: {
            status: state,
            peer: ada.id,
            message,
            receipt,
            cost: { coin },
            effects: applied ? ['cash.debit', 'stock.remove', 'items.add', 'supplied.emit'] : [],
            atUs: receipt.tick,
            commit: room.revision,
          },
        }
      }),
    )
  function reconcile(id: string, recover: boolean) {
    return run(async (host, room) => {
      const order = host.read().orders.find((o) => o.id === id)
      if (!recover && !host.order('helper', id)) return 'denied'
      if (!order || order.status !== 'pending') return order?.status ?? 'denied'
      const evidence = order.evidence
      if (evidence) {
        const { link } = await connect(room)
        const answer = await link.confirm(actionSchema.parse(evidence.message))
        if (answer.ok) {
          const original = { ...evidence, receipt: answer.value }
          return recover ? host.recover(id, original) : host.resolve('helper', id, original)
        }
      }
      host.unknown(id)
      return 'unknown'
    })
  }
  return {
    owner,
    watch,
    read,
    approve,
    submit,
    commit,
    close,
    generation,
    resolve: (id = 'R1') => reconcile(id, false),
    recover: (id = 'R1') => reconcile(id, true),
    resume: (id = 'R1') => run((host) => host.resume('Ada', id)),
    cancel: (plan = 'P2') => run((host) => host.cancel('Ada', plan)),
    revoke: () => run((host) => host.revoke('Ada')),
    edit: (quantity: number, revision = 3) =>
      run((host) => host.edit('Ada', { revision, replace: { quantity } })),
    advance: (timeUs: number) => run(async (_, room) => value(await room.advanceToTick(timeUs))),
    reprice: (unitPrice: number) =>
      run(async (_, room) => value(await room.send('reprice', unitPrice, 'Counter'))),
  }
}
