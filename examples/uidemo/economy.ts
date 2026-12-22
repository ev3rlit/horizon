import { items, describe, type Item, type Loot } from './content'
import {
  type State,
  type Game,
  type Order,
  eligible,
  credit,
  reward,
  warn,
  day,
  popup,
  ask,
  top,
} from './model'
export const stock: Item[] = ['ink', 'book', 'tea', 'stamp', 'flower']
export function quote(g: Game, index: number, n = 1) {
  const item = stock[index],
    price = [20, 40, 20, 60, 30][index],
    left = g.stock[index]
  const max = Math.min(left, Math.floor(g.bag.coin / price))
  return {
    item,
    price,
    left,
    max,
    after: g.bag.coin - n * price,
    reason: !left
      ? '품절'
      : !max
        ? '우편환 부족'
        : !Number.isInteger(n) || n < 1 || n > max
          ? '구매 가능 수량이 바뀌었어요'
          : '',
  }
}
export function purchase(s: State, index: number, n: number) {
  const q = quote(s.g, index, n)
  if (!q.item || q.reason) {
    warn(s, q.reason + ' · 현재 최대 ' + q.max + '개')
    return false
  }
  s.g.bag.coin = q.after
  s.g.stock[index] -= n
  credit(s.g, { [q.item]: n })
  s.h.windows = []
  reward(s, items[q.item] + ' × ' + n)
  return true
}
export function maximum(g: Game, o: Order) {
  return o.op === 'buy' ? quote(g, o.index!).max : g.bag[o.item!]
}
export function quantity(s: State, order: Order) {
  const max = maximum(s.g, order)
  if (!max)
    return warn(
      s,
      order.op === 'buy' ? quote(s.g, order.index!).reason : '선물이 부족해요',
      order.op === 'buy' ? (s.g.stock[order.index!] ? 'coin' : order.item) : order.item,
    )
  popup(s, 5, { order, item: order.item, quantity: 1 })
}
export function reviewQuantity(s: State) {
  const w = top(s),
    o = w.order!,
    n = w.quantity!
  if (!Number.isInteger(n) || n < 1 || n > maximum(s.g, o)) return warn(s, '수량을 다시 선택해 주세요.')
  ask(
    s,
    items[o.item!] +
      ' × ' +
      n +
      (o.op === 'buy'
        ? ' · 우편환 ' + s.g.bag.coin + ' → ' + quote(s.g, o.index!, n).after
        : ' · 선물할까요?'),
    { ...o, n },
  )
}
export function readMail(g: Game, id: string) {
  const m = g.mail.find((m) => m.id === id)
  if (m) m.read = true
}
export function claimMail(s: State, now: number, id?: string) {
  const all = s.g.mail.filter((m) => (!id || m.id === id) && eligible(m, now))
  if (!all.length) return false
  for (const m of all) {
    m.taken = true
    credit(s.g, m.loot)
  }
  reward(s, ...all.map((m) => m.from + ' · ' + describe(m.loot)))
  return true
}
export const dateKey = (now: number) => Math.floor(now / day)
export function missions(g: Game, now: number) {
  const d = dateKey(now)
  return [
    {
      name: '첫 신호',
      text: '우편 한 통 읽기',
      key: 'd' + d,
      value: g.mail.filter((m) => m.read).length,
      max: 1,
      loot: { book: 1 },
      page: 25,
    },
    {
      name: '항로 순찰',
      text: '배달 3회 누적',
      key: 'w' + Math.floor((d + 3) / 7),
      value: g.wins,
      max: 3,
      loot: { invite: 2 },
      page: 14,
    },
    {
      name: '첫 발령',
      text: '대원 4명 수집',
      key: 'collection',
      value: g.crew.length,
      max: 4,
      loot: { stamp: 2 },
      page: 21,
    },
  ].map((m) => ({
    ...m,
    done: g.claims.includes(m.key),
    ready: m.value >= m.max && !g.claims.includes(m.key),
  }))
}
export function claim(s: State, now: number, key: string) {
  const g = s.g
  let loot: Loot | undefined
  if (key === 'today') {
    if (g.attendance >= dateKey(now)) return false
    g.attendance = dateKey(now)
    loot = { coin: 50, ticket: 1 }
  } else {
    if (g.claims.includes(key)) return false
    if (key === 'event') {
      if (now >= g.eventEnd || !g.cleared || !g.bag.ink) return false
      g.bag.ink--
      loot = { invite: 3 }
    } else loot = missions(g, now).find((m) => m.key === key && m.ready)?.loot
    if (!loot) return false
    g.claims.push(key)
  }
  credit(g, loot)
  reward(s, describe(loot))
  return true
}
