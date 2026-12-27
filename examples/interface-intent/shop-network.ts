import {
  atLeast,
  atomic,
  component,
  emit,
  ensure,
  entity,
  event,
  increment,
  multiply,
  payload,
  ref,
  sequence,
  set,
  when,
  type Result,
} from '../../packages/engine/src/composition/index.js'
import { command, domain, integerInput } from '../../packages/engine/src/domains/index.js'
import {
  compileNetwork,
  grant,
  hz,
  localOnly,
  network,
  replica,
  replicate,
  replicationContract,
  serverOnly,
  visibleTo,
  type ActionRequest,
  type Receipt,
} from '../../packages/engine/src/network/index.js'

export const stock = ref('Counter', 'stock')
export const cash = ref('Counter', 'cash')
export const items = ref('Counter', 'items')
const price = ref('Counter', 'unitPrice')
const cost = multiply(ref('unitPrice'), payload())

// Only the owner can change the price, give an item or empty stock.
const market = domain(
  entity(
    'Counter',
    component('stock', 8),
    component('cash', 20),
    component('items', 0),
    component('unitPrice', 4),
    when(
      event('purchaseItem'),
      atomic(
        sequence(
          ensure(atLeast(ref('cash'), cost), 'supply.insufficient'),
          ensure(atLeast(ref('stock'), payload()), 'internal.inventory'),
          increment('cash', multiply(-1, cost)),
          increment('stock', multiply(-1, payload())),
          increment('items', payload()),
          emit('supplied', payload()),
        ),
      ),
    ),
    when(event('emptyStock'), set('stock', 0)),
    when(event('reprice'), set('unitPrice', payload())),
    when(event('gift'), increment('items', payload())),
  ),
  command('buy', 'purchaseItem', 'Counter', 1, integerInput(1, 3)),
)

export const shopDocument = network(
  market,
  replicationContract('supply.preview', 1, localOnly(price)),
  grant('Ada', 'buy', 'supply.insufficient'),
  replicate(stock, serverOnly()),
  replicate(cash, serverOnly(), visibleTo('Ada')),
  replicate(items, serverOnly(), visibleTo('Ada'), hz(20)),
)
export const shopPlan = compileNetwork(shopDocument)

export function value<T>(outcome: Result<T>): T {
  if (!outcome.ok) throw new Error(outcome.error.code)
  return outcome.value
}

/** Interpret a server result without treating an output failure as an uncommitted write. */
export function outcome(receipt?: Receipt): 'unknown' | 'applied' | 'rejected' {
  if (!receipt) return 'unknown'
  const { result } = receipt
  if (result.ok || result.error.context.committed === true) return 'applied'
  return result.error.context.committed === false ? 'rejected' : 'unknown'
}

export type ShopOptions = {
  session?: string
  initialItems?: number
  failDelivery?: boolean
  loseReply?: boolean
}

/** Run the existing Network v1 command and replica path without installing an Interface or an Intent. */
export function openCounter(options: ShopOptions = {}) {
  const outputs: number[] = []
  const host = shopPlan.server(options.session ?? 'Shop', {
    onEmit(output) {
      outputs.push(output.value)
      if (options.failDelivery) throw new Error('internal alert unavailable')
    },
  })
  if (options.initialItems) value(host.send('gift', options.initialItems, 'Counter'))
  const ada = replica('Ada')
  const bo = replica('Bo')
  const join = (client = ada) => value(client.accept(value(host.join(client.id))))
  join()
  join(bo)

  function order(quantity: number) {
    const write = value(ada.act('buy', quantity))
    const received = value(host.receive(ada.id, write))
    return { write, receipt: options.loseReply ? undefined : received }
  }

  function confirm(write: ActionRequest) {
    const reply = host.exchange(ada.id, ada.confirm(write))
    if (!reply.ok) return reply.error.code
    if (reply.value.kind !== 'confirmation') throw new Error('Expected a confirmation')
    return reply.value.receipt
  }

  function poll(timeUs: number) {
    value(host.advanceToTick(timeUs))
    const frame = value(host.exchange(ada.id, ada.poll(true)))
    if (frame.kind !== 'snapshot') throw new Error('Expected a full snapshot')
    value(ada.accept(frame))
    return {
      timeUs: frame.tick,
      sampleUs: frame.fields.find((field) => field.field === 'Counter.items')?.tick,
      items: ada.authoritative(items),
      cash: ada.authoritative(cash),
    }
  }

  const state = () => ({ stock: host.read(stock), cash: host.read(cash), items: host.read(items) })
  return {
    host,
    ada,
    bo,
    outputs,
    join,
    order,
    confirm,
    poll,
    state,
    unitPrice: () => host.read(price),
    close: host.dispose,
  }
}

/** Capture the direct command and two full snapshots used as the control for the delegated order. */
export function directShop() {
  const counter = openCounter()
  try {
    const { receipt } = counter.order(2)
    return {
      receipt,
      state: counter.state(),
      outputs: counter.outputs,
      frames: [counter.poll(20_000), counter.poll(50_000)],
    }
  } finally {
    counter.close()
  }
}
