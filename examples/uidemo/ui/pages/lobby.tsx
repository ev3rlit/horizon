import {
  ArrowUpRight,
  ChevronRight,
  ChevronsRight,
  Mail,
  IdCard,
  Settings,
  UsersRound,
  Send,
} from 'lucide-react'
import { Action, Link, Resource } from '../features/actions'
import { Portrait, src } from '../entities/media'
import { Dot } from '../shared/Button'

import { useSession } from '../features/session'
import { crew, stations } from '../../content'
import { go, counts, popup } from '../../model'
import { MenuLinks, officeLinks } from '../widgets/Menu'

function Dispatch() {
  const { s } = useSession()
  const { cleared, settings } = s.g
  const route = stations.filter((station) => station.cost > 0)
  const stop = route[Math.min(cleared, route.length - 1)]
  const finished = cleared === route.length
  return (
    <Action
      id="to14"
      variant="primary"
      className="depart"
      doit={() => go(s, 14, { tab: Math.floor(stop.id / 3), selection: stop.id })}
    >
      <span className="route-strip">
        <span className="rail-code">{finished ? 'ALL CLEAR' : 'NEXT STOP'}</span>
        <b>{stop.number}</b>
        {stop.name}
        <span className="track" aria-label={cleared + ' / ' + route.length}>
          {route.map(({ id }) => (
            <i key={id} className={id < cleared ? 'passed' : id === cleared ? 'next' : ''} />
          ))}
        </span>
      </span>
      <span className="boarding">
        <strong>{settings.english ? 'Depart' : '출격'}</strong>
        <span className="rail-code">{settings.english ? '출격' : 'DISPATCH'}</span>
        <ChevronsRight />
      </span>
    </Action>
  )
}
export function Lobby() {
  const { s } = useSession()
  const g = s.g,
    p = g.profile,
    c = crew[p.lead],
    now = Date.now(),
    mail = counts(g, now),
    offices = officeLinks(g, now)
  const talk = () => popup(s, 12, { lines: [c.line, c.letter] })
  return (
    <>
      <div className="lobbytop flex justify-between items-start">
        <Action id="to3" doit={() => go(s, 3)}>
          <Portrait id={c.id} />
          <span className="min-w-0 text-left">
            <strong className="block truncate">{p.name} 국장</strong>
            <span className="flex items-center">
              {p.badge}
              <span className="rail-code">EXP {g.xp}</span>
            </span>
          </span>
          <ChevronRight />
        </Action>
        <div className="rail-tools flex items-center">
          <Resource item="ticket" />
          <Resource item="coin" />
          <Action id="to5" label={g.settings.english ? 'Settings' : '설정'} doit={() => go(s, 5)}>
            <Settings />
          </Action>
          <MenuLinks list={offices} />
        </div>
      </div>
      <Action id="talk" className="lead" label="대표 대원과 대화" doit={talk}>
        {c.id === 0 ? (
          <img className="salute" draggable={false} src={src('salute')} alt={c.name} />
        ) : (
          <Portrait id={c.id} full />
        )}
      </Action>
      <nav className="quick flex flex-col" aria-label="바로가기">
        <Link to={25} dot={!!(mail.unread || mail.ready)}>
          <Mail />
          우편함
        </Link>
        {offices
          .filter(([id]) => [24, 26].includes(id))
          .reverse()
          .map(([id, Icon, title, dot]) => (
            <Action key={id} id={'quick' + id} doit={() => go(s, id)}>
              <Icon />
              {title}
              {dot && <Dot />}
            </Action>
          ))}
      </nav>

      <div className="speech">
        <Action id="duty" label={c.name + ' 상세'} doit={() => go(s, 7, { hero: c.id })}>
          <IdCard />
          <strong>{c.name}</strong>
          <span className="rail-code">{c.role}</span>
          <ChevronRight />
        </Action>
        <Action id="greeting" doit={talk}>
          {c.line}
        </Action>
      </div>
      <div className="dock">
        <div className="flex">
          <Link to={6}>
            <UsersRound />
            <span>
              {g.settings.english ? 'Crew' : '대원'}
              <span className="rail-code">
                {g.settings.english ? '' : 'CREW '}
                {g.crew.length}/{crew.length}
              </span>
            </span>
            <ArrowUpRight />
          </Link>
          <Link to={21}>
            <Send />
            <span>
              {g.settings.english ? 'Recruit' : '모집'}
              <span className="rail-code">
                {g.settings.english ? 'Invites' : '초대장'} × {g.bag.invite}
              </span>
            </span>
            <ArrowUpRight />
          </Link>
        </div>
        <Dispatch />
      </div>
    </>
  )
}
