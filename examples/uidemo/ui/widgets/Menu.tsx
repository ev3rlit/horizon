import { CalendarDays, Gift, Menu, Package, ScrollText, ShoppingBag, Newspaper } from 'lucide-react'
import { type Game, current } from '../../model'
import { dateKey, missions } from '../../economy'
import { Action, Link } from '../features/actions'
import { useSession } from '../features/session'
import { Dot } from '../shared/Button'
export function officeLinks(g: Game, now: number) {
  return [
    [4, Newspaper, '게시판'],
    [23, Package, '가방'],
    [24, ShoppingBag, '상점'],
    [26, ScrollText, '임무', missions(g, now).some((m) => m.ready)],
    [27, CalendarDays, '출석', g.attendance < dateKey(now)],
    [28, Gift, '이벤트', g.cleared > 0 && !g.claims.includes('event') && now < g.eventEnd],
  ] as const
}
export function MenuLinks({ list }: { list: ReturnType<typeof officeLinks> }) {
  const { s } = useSession()
  const r = current(s)
  return (
    <>
      <Action id="menu" aria-expanded={r.tab === 1} label="메뉴" doit={() => (r.tab = r.tab ? 0 : 1)}>
        <Menu />
        {list.some((x) => x[3]) && <Dot />}
      </Action>
      {r.tab === 1 && (
        <div className="submenu grid grid-cols-3 gap-2">
          {list.map(([id, Icon, title, dot]) => (
            <Link key={id} to={id} dot={dot}>
              <Icon />
              {title}
            </Link>
          ))}
        </div>
      )}
    </>
  )
}
