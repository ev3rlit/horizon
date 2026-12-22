import { initial, envelope } from './model'
export function fixture(name: 'A' | 'B' | 'C' | 'D' | 'E', now = Date.now()) {
  const g = initial(now)
  g.guide = false
  if (name === 'A') {
    g.cleared = 2
    g.bag.ticket = 2
  }
  if (name === 'B') {
    g.mail = [
      envelope('A', 'A', '유효한 편지', { coin: 30 }),
      envelope('B', 'B', '오늘의 소식', { coin: 20 }, now + 50000),
      envelope('C', 'C', '지난 소식', { coin: 90 }, now - 1),
      envelope('D', 'D', '첨부 없는 편지'),
    ]
    g.mail[1].read = g.mail[2].read = true
  }
  if (name === 'C') g.bag.coin = 65
  return g
}
