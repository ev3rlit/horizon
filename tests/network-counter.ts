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
  seconds,
  when,
} from '../packages/engine/src/composition'
import { command, domain, integerInput, tone } from '../packages/engine/src/domains'
import {
  grant,
  network,
  replicate,
  serverOnly,
  visibleTo,
  replicationContract,
  localOnly,
} from '../packages/engine/src/network'

export const stock = ref('Counter', 'stock'),
  cash = ref('Counter', 'cash'),
  items = ref('Counter', 'items')
const cost = multiply(ref('unitPrice'), payload())
export const trading = domain(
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
    when(event('emptyStock'), increment('stock', -8)),
  ),
  command('buy', 'purchaseItem', 'Counter', 1, integerInput(1, 3)),
  command('remove', 'emptyStock', 'Counter'),
  tone('supplied', { frequency: 420, duration: seconds(0.2), gain: 0.1 }),
)
export const counter = () =>
  network(
    trading,
    replicationContract('supply.preview', 1, localOnly(ref('Counter', 'unitPrice'))),
    grant('Ada', 'buy', 'supply.insufficient'),
    replicate(stock, serverOnly()),
    replicate(cash, serverOnly(), visibleTo('Ada')),
    replicate(items, serverOnly(), visibleTo('Ada')),
  )
