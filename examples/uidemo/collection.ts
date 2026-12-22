import { crew, gear, items, member, type Loot } from './content'
import {
  type State,
  type Game,
  type Order,
  credit,
  missing,
  who,
  reward,
  warn,
  popup,
  go,
  current,
  envelope,
} from './model'

export const owned = (g: Game, id: number) => g.crew.some((m) => m.id === id)
export function pool(g: Game) {
  const unowned = crew.filter((x) => !owned(g, x.id))
  return !g.history.length && unowned.length ? unowned : crew
}
function enlist(g: Game, id: number) {
  g.crew.push(member(id))
  g.mail.unshift({ ...envelope('join' + id, crew[id].name, crew[id].line), hero: id })
}
function spend(s: State, cost: Loot) {
  const need = missing(s.g, cost)[0]
  if (!need) {
    credit(s.g, cost, -1)
    return true
  }
  warn(s, items[need.item] + ' ' + need.n + '개 부족', need.item)
  return false
}
export function collect(s: State, o: Order) {
  const g = s.g,
    m = who(s),
    i = o.index!,
    n = o.n!,
    page = current(s).page
  switch (o.op) {
    case 'draw': {
      if (![21, 22].includes(page) || ![1, 5].includes(n) || !spend(s, { invite: n })) return false
      g.last = []
      for (let j = 0; j < n; j++) {
        g.seed = (Math.imul(g.seed, 1664525) + 1013904223) >>> 0
        const options = pool(g),
          id = options[Math.floor((g.seed / 4294967296) * options.length)].id
        const fresh = !owned(g, id)
        if (fresh) enlist(g, id)
        else g.bag.seal++
        const row = { id, fresh }
        g.last.push(row)
        g.history.push(row)
      }
      go(s, 22, {}, page === 22)
      if (!g.settings.reduced) popup(s, 7, { tab: 0 })
      return true
    }
    case 'trade':
      if (page !== 24 || !crew[i] || owned(g, i) || !spend(s, { seal: 2 })) return false
      enlist(g, i)
      reward(s, crew[i].name + ' 영입')
      return true
    case 'gear':
      if (page !== 11 || !gear[i]) return false
      if (g.equipment[i] === m.id) g.equipment[i] = -1
      else {
        gear.forEach((x, j) => {
          if (x[1] === gear[i][1] && g.equipment[j] === m.id) g.equipment[j] = -1
        })
        g.equipment[i] = m.id
      }
      s.toast = '장비 변경 완료'
      return true
    case 'gift': {
      const k = o.item
      if (
        page !== 13 ||
        !Number.isInteger(n) ||
        n < 1 ||
        !(k === 'tea' || k === 'flower') ||
        !spend(s, { [k]: n })
      )
        return false
      m.bond += n * (k === 'tea' ? 1 : 2)
      const id = 'bond' + m.id
      if (m.bond >= 2 && !g.mail.some((x) => x.id === id)) {
        g.mail.unshift({
          ...envelope(id, crew[m.id].name, crew[m.id].letter, { invite: 1 }),
          hero: m.id,
        })
        s.notice = id
      }
      s.h.windows = []
      popup(s, 12, {
        message: crew[m.id].name,
        lines: ['이건 제가 좋아하는 ' + items[k] + '네요. 고마워요!', crew[m.id].line],
      })
      return true
    }
    case 'rank':
      if (page !== 9 || m.lv < 5 || m.rank || !spend(s, { stamp: 2 })) return false
      m.rank++
      s.toast = '돌파 · 레벨 상한 10'
      return true
    case 'skill':
      if (page !== 10 || m.skill >= 3 || !spend(s, { book: m.skill })) return false
      m.skill++
      s.toast = '스킬 강화 · Lv.' + m.skill
      return true
    default:
      return false
  }
}
