/** @jsxImportSource everlight-engine/ui */
import { ui, type Part } from 'everlight-engine/ui'
import type { Result } from 'everlight-engine/result'

const ok = <T,>(r: Result<T>) => {
  if (!r.ok) throw Error(r.error.code)
  return r.value
}
const document = (body: Part) =>
  ui.define({
    id: 'cart',
    version: 1,
    kind: 'widget',
    inputs: { price: { type: 'integer', unit: 'coin', default: 4 } },
    effects: { buy: ui.ref('market', 'buy', 1) },
    body,
  })
const order = (count: number) => ({
  activate: ui.request('buy', { count: ui.constant(count), price: ui.input('price') }),
})
const fn = (count: number) =>
  document(
    ui.group('cart', [
      ui.text('title', '장바구니'),
      ui.control('submit', { name: '주문', role: 'button', outputs: order(count) }),
    ]),
  )
const jsx = (count: number) =>
  document(
    <group key="cart">
      <text key="title">장바구니</text>
      <control key="submit" name="주문" role="button" outputs={order(count)} />
    </group>,
  )

export function testPurchase() {
  const serialize = (d: ReturnType<typeof fn>) => ok(ui.write(d))
  const baseline = serialize(fn(2))
  const reverse = jsx(2)
  const reversed = document({ ...reverse.body!, children: [...reverse.body!.children!].reverse() })
  if (
    serialize(jsx(2)) !== baseline ||
    serialize(jsx(1)) === baseline ||
    serialize(reversed) === baseline
  )
    throw Error('order contract')
  return [fn, jsx].map((create, i) => {
    const plan = ok(ui.compile(ok(ui.read(serialize(create(2)), 'json'))))
    const writes: unknown[] = []
    const session = ok(
      ok(
        plan.prepare(
          { id: 'buyer' + i, inputs: {}, allowed: () => true, request: (e) => writes.push(e.args) },
          { mode: 'live' },
        ),
      ).commit(),
    )
    const target = session.read()!.children[1]
    const ticket = session.begin(target.key)!
    if (!session.release(ticket) || session.release(ticket)) throw Error('duplicate')
    session.dispose()
    if (writes.length !== 1) throw Error('order count')
    return writes[0]
  })
}
