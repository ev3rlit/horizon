import {
  createInterfaceHost,
  type InterfaceSource,
  type InterfaceGrant,
} from 'everlight-engine/interface'
import {
  component,
  emit,
  entity,
  err,
  event,
  increment,
  issue,
  ok,
  publisher,
  when,
} from '../../packages/engine/src/composition/index.js'
import { command, compileDomain, domain } from '../../packages/engine/src/domains/index.js'
import { compileScout, scoutSpec } from './scout.js'
import { methods } from './scout-domain.js'
import { approvalScreen, openShop, judgePurchase, shopInterface } from './shop.js'
import { outcome, type ShopOptions } from './shop-network.js'

const bell = compileDomain(
  domain(
    entity(
      'Bell',
      component('count', 0),
      when(event('strike'), increment('count', 1), emit('danger', 1)),
    ),
    command('ring', 'strike', 'Bell'),
  ),
)

function openAlerts() {
  const attempts: string[] = []
  const entries = new Map<string, { key: string; cue: string; timeUs: number }>()
  let receive: (key: string) => boolean = () => true
  let lose = false,
    gap = false
  const sink = publisher({ stream: 'Alerts', policy: { kind: 'idempotent', capacity: 4 } }, (item) => {
    if (item.kind !== 'output' || item.data.name !== 'danger') return ok(null)
    const { key, tick: timeUs } = item
    attempts.push(key)
    if (!entries.has(key)) {
      entries.set(key, { key, timeUs, cue: item.data.name })
      if (entries.size > 32) {
        entries.delete(entries.keys().next().value!)
        gap = true
      }
    }
    if (!receive(key)) return err(issue('alert.incomplete'))
    if (lose) {
      lose = false
      return err(issue('alert.noAck'))
    }
    return ok(null)
  })
  const { act, run } = bell.create({ publishers: [sink] })
  return {
    bind(deliver: typeof receive) {
      receive = deliver
    },
    ring(loseAck = false) {
      lose = loseAck
      return act('ring')
    },
    retry: sink.retry,
    attempts,
    pending: sink.pending,
    history: () => ({ gap, entries: [...entries.values()] }),
    close: () => run.dispose(),
  }
}

type Shop = ReturnType<typeof openShop>
type Order = ReturnType<Shop['propose']>

// The approval and network retain the original envelope. Reading must never call confirm.
function orderPort(order: Order) {
  let reconciled = false
  let originalGoal: string | undefined
  const status = () => {
    const r = order.report()
    const { ledger, evaluation, receipt, result } = r
    if (!ledger.request) throw Error('No request')
    const pending = ledger.status === 'unknown' && evaluation.cost === 'pending'
    const accepted = ledger.status === 'accepted'
    const status = pending ? 'pending' : ledger.status
    const charge = accepted || ledger.status === 'unknown' ? null : ledger.spent.coin
    const code =
      status === 'rejected' && receipt && !receipt.result.ok ? receipt.result.error.code : undefined
    return {
      recordRevision:
        (accepted ? 1 : reconciled ? 3 : 2) +
        Number(originalGoal !== undefined && originalGoal !== evaluation.goal),
      intent: 'I7',
      intentRevision: ledger.revision,
      action: 'buy',
      value: 2,
      unit: 'item',
      status,
      delivery: accepted || status === 'cancelled' || status === 'rejected' ? 'none' : r.delivery,
      ...(status === 'applied' && result ? { commit: result.commit, atUs: result.atUs } : {}),
      ...(code ? { code: code === 'supply.insufficient' ? code : 'network.actionRejected' } : {}),
      cost: { unit: 'coin', limit: 8, reserved: ledger.reserved.coin, spent: charge },
      requests: ledger.requests,
      requestLimit: 1,
      throughUs: 1_000_000,
      evaluation: accepted ? judgePurchase(r.evidence, ledger.requests, 'awaiting') : evaluation,
    }
  }
  return {
    ref: (subject: string) =>
      subject === 'Ada' || (subject === 'helper' && order.current.delegate === subject)
        ? order.approval.read().request
        : undefined,
    read: status,
    execute() {
      const result = order.execute('helper', 'R1')
      originalGoal ??= order.report().evaluation.goal
      return result
    },
    resolve() {
      const ledger = order.approval.read()
      if (reconciled || ledger.status !== 'unknown' || !ledger.request) return
      const answer = order.confirm('helper', ledger.request)
      reconciled = answer === 'applied' || answer === 'rejected' || answer === 'network.expired'
    },
  }
}

const scoutPlan = compileScout({ initial: 799, maxHp: 1000, potions: 2 })
const scoutGrant: InterfaceGrant = {
  revision: 1,
  fields: Object.keys(scoutSpec.fields),
  actions: Object.keys(scoutSpec.actions),
  submit: true,
  events: true,
  errors: ['supply.insufficient'],
}
const account: InterfaceGrant = {
  revision: 0,
  fields: Object.keys(shopInterface.fields),
  actions: ['buy'],
  submit: true,
  orders: 'detail',
  errors: ['supply.insufficient', 'network.actionRejected'],
}
const spectator = (revision: number): InterfaceGrant => ({ revision, fields: ['stock'], actions: [] })

/** Start one authenticated example owner. Only pass attached connections to clients.
 * The opaque IDs and bases belong to the transport, not to the simulation. */
export function openLiveExample(options: ShopOptions & { potions?: number; boRevision?: number } = {}) {
  const shop = openShop(options)
  const order = shop.propose()
  const delegated = orderPort(order)
  const viewers = { Ada: shop.viewer('Ada'), Bo: shop.viewer('Bo') }
  const alerts = openAlerts()
  const scout = (
    options.potions === undefined
      ? scoutPlan
      : compileScout({ initial: 799, maxHp: 1000, potions: options.potions })
  ).open('threshold')
  const ids = { scout: 'scout-' + crypto.randomUUID(), shop: 'shop-' + crypto.randomUUID() }
  const recovery: InterfaceSource = {
    id: ids.scout,
    definition: scoutSpec,
    criterion: { metric: 'hpRatio', minimum: 0.8, unit: 'ratio' },
    actions: {
      potion: {
        name: 'quantity',
        unit: 'bottle',
        effect: '물약 1병 소비, 체력 ' + methods.potion.amount + '포인트 회복',
        requires: 'potions',
      },
      spell: {
        name: 'casts',
        unit: 'cast',
        effect: '마나 1포인트 소비, 체력 ' + methods.spell.amount + '포인트 회복',
        requires: 'mana',
      },
    },
    observe: scout.port.observe,
    events: alerts.history,
    execute(_subject, input, action, value) {
      const index = scout.receipts.length
      const accepted = scout.port.invoke(input, action, value)
      const receipt = scout.receipts[index]
      if (!accepted && receipt && !receipt.ok && receipt.error.context.committed !== true)
        return {
          status: 'rejected',
          delivery: 'none',
          ...(receipt.error.code === 'empty' ? { code: 'supply.insufficient' } : {}),
        }
      if (!receipt) return { status: 'unknown', delivery: 'unconfirmed' }
      const { commit, timeUs } = scout.port.observe()
      return { status: 'applied', delivery: receipt.ok ? 'delivered' : 'failed', commit, atUs: timeUs }
    },
  }
  const market: InterfaceSource = {
    id: ids.shop,
    definition: shopInterface,
    criterion: { metric: 'items', minimum: 2, unit: 'item' },
    actions: {
      buy: { name: 'quantity', unit: 'item', effect: '코인을 지불하고 지정한 수량만큼 물품 구매' },
    },
    stamp: shop.stamp,
    observe(subject) {
      return viewers[subject as keyof typeof viewers].client.observe()
    },
    order: delegated,
    execute(subject, input, _action, value) {
      const viewer = viewers[subject as keyof typeof viewers]
      if (!viewer.client.buy(input, value)) return { status: 'rejected', delivery: 'none' }
      const { receipt, commit, atUs } = viewer.lastOrder()!
      if (!receipt || outcome(receipt) === 'unknown')
        return { status: 'pending', delivery: 'unconfirmed' }
      if (!receipt.result.ok && outcome(receipt) === 'rejected')
        return { status: 'rejected', delivery: 'none', code: receipt.result.error.code }
      return { status: 'applied', delivery: receipt.result.ok ? 'delivered' : 'failed', commit, atUs }
    },
  }
  const host = createInterfaceHost([recovery, market], () => crypto.randomUUID())
  function setShopPolicy(subject: 'Ada' | 'Bo', grant: InterfaceGrant) {
    host.setPolicy(subject, {
      ...(subject === 'Ada' ? { [ids.scout]: scoutGrant } : {}),
      [ids.shop]: grant,
    })
  }
  setShopPolicy('Ada', account)
  setShopPolicy('Bo', spectator(options.boRevision ?? 1))
  host.setPolicy('helper', {
    [ids.shop]: { revision: 1, fields: [], actions: [], orders: 'status', resolve: true },
  })
  return {
    ids,
    host,
    scout,
    shop,
    order,
    alerts,
    seal: order.seal,
    limit(subject: 'Ada' | 'Bo', revision: number) {
      if (subject === 'Ada') order.approval.revoke(subject)
      setShopPolicy(subject, spectator(revision))
    },
    restore(revision: number) {
      setShopPolicy('Ada', { ...account, revision })
    },
    approve() {
      approvalScreen(order).press('approveOrder')
    },
    execute: delegated.execute,
    close() {
      host.close()
      alerts.close()
      scout.close()
      shop.close()
    },
  }
}
