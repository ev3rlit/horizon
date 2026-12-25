import {
  add,
  atLeast,
  atomic,
  component,
  emit,
  ensure,
  entity,
  event,
  field,
  increment,
  integerInput,
  multiply,
  numberInput,
  payload,
  ref,
  sequence,
  when,
} from '../packages/engine/src/composition'
import { command, domain, recordInput, sphere, sweep } from '../packages/engine/src/domains'
import { grant, network, replicate, serverOnly, visibleTo } from '../packages/engine/src/network'

export const balance = ref('Shop', 'balance'),
  shipments = ref('Shop', 'shipments')
const total = add(multiply(payload('quantity'), payload('unitCost')), payload('freight'))
export const shop = entity(
  'Shop',
  component('balance', 50),
  component('shipments', 0),
  when(
    event(
      'orderSigned',
      field('quantity', integerInput(1, 12)),
      field('freight', numberInput(0, 15)),
      field('unitCost', integerInput(1, 100)),
    ),
    atomic(
      sequence(
        ensure(atLeast(ref('balance'), total), 'market.funds'),
        increment('balance', multiply(-1, total)),
        increment('shipments', 1),
        emit('billed', total),
      ),
    ),
  ),
)
export const standard = { quantity: 1, freight: 0, unitCost: 7 }
export const options = recordInput(
  field('quantity', integerInput(1, 4)),
  field('freight', numberInput(0, 8)),
)
export const purchase = command('buy', 'orderSigned', 'Shop', standard, options)
export const approach = sweep('approach', 'orderSigned', {
  from: [0, 0, 1],
  to: [6, 0, 1],
  value: standard,
  input: options,
})
export const market = domain(
  shop,
  sphere('Shop', [3, 0, 1], 1),
  purchase,
  approach,
  command('orderOne', 'orderSigned', 'Shop', standard),
)
export const orders = () =>
  network(
    market,
    grant('Ada', 'buy', 'market.funds'),
    grant('Ada', 'orderOne'),
    grant('Bo', 'approach'),
    replicate(balance, serverOnly(), visibleTo('Ada')),
    replicate(shipments, serverOnly()),
  )
