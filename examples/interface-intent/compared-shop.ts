import { comparePlans, createInterfaceHost, type InterfaceSource } from 'everlight-engine/interface'
import { ref } from '../../packages/engine/src/composition/index.js'
import { err, issue } from '../../packages/engine/src/result.js'
import type { openDelegatedShop } from './delegated-shop.js'
import { openHud } from './hud.js'
import { shopInterface } from './shop.js'
import { cash, items, stock, value } from './shop-network.js'

type Shop = Awaited<ReturnType<typeof openDelegatedShop>>
type Stage = Parameters<Shop['watch']>[0]['stage']
type Viewer = 'Ada' | 'Bo' | 'helper'
const price = ref('Counter', 'unitPrice')
const stale = () => err(issue('interface.stale', { kind: 'rejection' }))

/** Read the order and the world in one owner turn. Only the owner of the intent gets
 * a comparison. A prediction never issues a command or acknowledges the receipt. */
function project([host, room]: Parameters<Stage>, viewer: Viewer, key: string) {
  if (viewer === 'helper' && host.read().revoked) throw Error('interface.denied')
  const order = host.order(viewer, key)
  const intent = host.intent(viewer)
  const target = intent && Number(intent.arguments.quantity)
  const observation = {
    commit: room.revision,
    timeUs: room.tick,
    revision: intent?.revision ?? 0,
    values: { stock: room.read(stock), cash: room.read(cash), items: room.read(items) },
  }
  if (!order?.reserved || !intent || target === undefined) return { observation, order, target }
  const ledger = host.read()
  const original = ledger.orders.find((entry) => entry.id === key)!
  const have = observation.values.items
  const { stop, candidates, unchecked, selected } = comparePlans(
    {
      strategy: { kind: 'best', prefer: 'min' },
      limit: 2,
      limits: {
        coin: original.review.selected.limits.coin - ledger.spent.coin - ledger.reserved.coin,
      },
      orders: ledger.orders.map(({ status }) => ({ status })),
    },
    [
      { id: 'keep', quantity: 0 },
      { id: 'buy', quantity: Math.max(1, target - have) },
    ],
    ({ quantity }) => {
      const coin = quantity * room.read(price)
      return {
        satisfied: have + quantity >= target,
        score: coin,
        cost: { coin },
        available:
          quantity <= shopInterface.actions.buy.max &&
          quantity <= observation.values.stock &&
          coin <= observation.values.cash,
      }
    },
  )
  const detail = {
    action: 'buy',
    requests: ledger.requests,
    intentRevision: order.intentRevision,
    currentRevision: intent.revision,
    cost: { unit: 'coin', spent: order.spent?.coin ?? null, reserved: order.reserved.coin },
    comparison: {
      stop,
      checked: candidates.map(({ id }) => id),
      unchecked,
      ...(selected && { selected }),
    },
  }
  return { observation, order, target, detail }
}

/** Keep attach on the trusted side. Both clients follow the same durable order. Only
 * the helper's CLI may confirm it, and no client here has a purchase capability. */
export function openShopComparison(shop: Shop, key = 'R1') {
  const id = 'market-' + crypto.randomUUID()
  let epoch = 0
  let detach: (() => void) | undefined

  function clear() {
    epoch++
    detach?.()
    detach = undefined
  }

  async function attach(viewer: Viewer) {
    clear()
    const scope = epoch
    const active = () => scope === epoch
    let sample: ReturnType<typeof project>
    let reset: (() => void) | undefined
    // Subscribe before enqueuing the first read. An intervening edit, handover
    // or revocation must also reach the HUD when no CLI request follows it.
    const stop = shop.watch({
      clear,
      stage(...args) {
        const next = project(args, viewer, key)
        return () => {
          if (sample?.order && !next.order) return clear()
          if (JSON.stringify(sample) === JSON.stringify(next)) return
          sample = next
          reset?.()
        }
      },
    })
    detach = stop
    try {
      value(await shop.owner.transact(shop.generation, () => undefined))
    } catch (error) {
      if (active()) clear()
      throw error
    }
    if (!active()) throw Error('interface.stale')
    let confirm = false
    const source: InterfaceSource = {
      id,
      definition: shopInterface,
      get criterion() {
        return { metric: 'items', minimum: sample.target ?? 0, unit: 'item' }
      },
      actions: {},
      execute: () => ({ status: 'rejected', delivery: 'none' }),
      observe(subject) {
        return {
          ...sample.observation,
          run: id,
          generation: shop.generation,
          target: shopInterface.target,
          clock: shopInterface.clock,
          subject,
          actions: {},
          goal: shopInterface.goal.id,
          version: 1,
          condition:
            sample.target === undefined ? null : sample.observation.values.items >= sample.target,
        }
      },
      order: {
        ref: (who) => (who === viewer ? sample.order?.ref : undefined),
        read() {
          if (!sample.order) throw Error('interface.denied')
          const { recordRevision, status } = sample.order
          return { recordRevision, status, ...sample.detail }
        },
        resolve() {
          // The synchronous P2 dispatcher validates the transport, reference and grant.
          // Await the actual Network confirmation before projecting its result below.
          confirm = true
        },
      },
    }
    const host = createInterfaceHost([source], () => crypto.randomUUID())
    host.setPolicy(viewer, {
      [id]: {
        revision: 1,
        fields: viewer === 'Ada' ? ['stock', 'cash', 'items'] : viewer === 'Bo' ? ['stock'] : [],
        actions: [],
        ...(viewer === 'Ada'
          ? ({ orders: 'detail' } as const)
          : viewer === 'helper'
            ? ({ orders: 'status', resolve: true } as const)
            : {}),
      },
    })
    const display = host.attach(viewer, true)
    const hud = openHud(display.connection)
    reset = () => display.authenticate(viewer)
    const cli = host.attach(viewer).connection
    detach = () => {
      stop()
      host.close()
      hud.close()
    }

    async function exchange(request: unknown) {
      try {
        if (!active() || !(await shop.owner.read()).ok || !active()) return stale()
        confirm = false
        const response = cli.call(request)
        if (!response.ok || !confirm) return response
        await shop.resolve(key)
        if (!active()) return stale()
        return cli.call({ op: 'read', id, ref: key })
      } catch {
        if (active()) clear()
        return stale()
      }
    }
    function summary() {
      const cost = active() && sample.detail?.cost
      return cost ? { orders: 1, reserved: cost.reserved, spent: cost.spent } : undefined
    }
    return { hud, exchange, summary }
  }
  return { attach, close: clear }
}
