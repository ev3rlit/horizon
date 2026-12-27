import type { DelegatedOrder, DelegationOutcome, DelegationPolicy } from 'everlight-engine/interface'
import { openCounter, outcome } from './shop-network.js'

type Counter = ReturnType<typeof openCounter>
const effects = ['cash.debit', 'stock.remove', 'items.add', 'supplied.emit']

/** The race deliberately permits two independently approved purchases under one grant. */
export function shopGrant(
  inspect: DelegationPolicy['inspect'],
  options: { race?: boolean; scope?: boolean; lineage?: string } = {},
): DelegationPolicy {
  const { race = false, scope = false, lineage = 'market' } = options
  return {
    publicId: crypto.randomUUID(),
    lineage,
    grant: 'G4',
    owner: 'Ada',
    delegate: 'helper',
    actor: 'Ada',
    generation: 4,
    clock: 'shop',
    startUs: 0,
    expiresUs: 900_000,
    throughUs: 1_000_000,
    definition: 'stockUp@1',
    rules: 'market@1',
    mode: scope ? 'scope' : 'fixed',
    intent: { id: 'I7', revision: 3, arguments: { quantity: race ? 4 : 2 } },
    limits: { coin: 8 },
    requests: race ? 2 : 1,
    replacements: 0,
    access: {
      Ada: { read: true, edit: ['quantity'] },
      helper: { read: false, edit: [], execute: true, resolve: true },
    },
    validate(intent) {
      const n = intent.arguments.quantity
      return typeof n === 'number' && Number.isSafeInteger(n) && n >= 1 && n <= (race ? 4 : 3)
    },
    generate(intent) {
      const quantity = Number(intent.arguments.quantity)
      return (race && quantity === 4 ? ['A', 'B'] : ['P2']).map((id) => ({
        id,
        step: 'S1',
        replacements: [],
        candidates: [
          {
            action: 'buy',
            version: 1,
            target: 'Counter',
            value: id === 'P2' ? quantity : 2,
            effects: [...effects],
            limits: { coin: 8 },
            requires: [],
          },
        ],
      }))
    },
    inspect,
  }
}

export function inspectPurchase(counter: Counter): DelegationPolicy['inspect'] {
  return (step, intent) => {
    const { cash, stock, items } = counter.state()
    const coin = counter.unitPrice() * step.value
    return {
      allowed: counter.ada.actions().some((a) => a.id === step.action),
      available: stock >= step.value && cash >= coin,
      satisfied: items >= Number(intent.arguments.quantity),
      timeUs: counter.host.tick,
      cost: { coin },
    }
  }
}

/** Keep the original Network evidence, including the debit when the reply goes missing. */
export function executePurchase(
  counter: Counter,
  order: DelegatedOrder,
  cost: Record<string, number>,
): DelegationOutcome {
  const { value } = order.review.selected
  const before = counter.state()
  const count = counter.outputs.length
  const { write, receipt } = counter.order(value)
  const confirmed = receipt ?? counter.confirm(write)
  if (typeof confirmed === 'string') return { status: 'unknown' }
  const status = outcome(confirmed)
  if (status !== 'applied') return { status }
  const after = counter.state()
  if (
    before.cash - after.cash !== cost.coin ||
    before.stock - after.stock !== value ||
    after.items - before.items !== value ||
    counter.outputs.length !== count + 1 ||
    counter.outputs[count] !== value
  )
    return { status: 'unknown' }
  return {
    status: receipt ? 'applied' : 'pending',
    evidence: {
      status: 'applied',
      peer: 'Ada',
      message: write,
      receipt: confirmed,
      cost,
      effects: [...effects],
      atUs: counter.host.tick,
      commit: write.sequence,
    },
  }
}
