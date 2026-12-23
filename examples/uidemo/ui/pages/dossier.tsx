import {
  ArrowUp,
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  ChevronsUp,
  Heart,
  HeartPulse,
  Pin,
  Shirt,
  Swords,
  Zap,
  Umbrella,
  Cross,
  RadioTower,
  Compass,
  Wrench,
  Send,
  LampWallUp,
} from 'lucide-react'
import { Action } from '../features/actions'
import { Portrait } from '../entities/media'

import { useSession } from '../features/session'
import { current, go, who, cap, code, assignLead } from '../../model'
import { crew, gear, health, potency, power, units } from '../../content'

const insignia = [
  ['YEOUL', Zap],
  ['DANBI', Umbrella],
  ['ONYU', Cross],
  ['RAON', RadioTower],
  ['MIRO', Compass],
  ['SOHA', Wrench],
  ['YURI', Send],
  ['HAEJIN', LampWallUp],
] as const
const slotCount = new Set(gear.map(([, slot]) => slot)).size

function CrewStrip() {
  const { s } = useSession()
  const members = s.g.crew,
    selected = who(s),
    index = members.indexOf(selected)
  function select(id: number) {
    current(s).hero = id
  }
  return (
    <nav className="crew-strip" aria-label="보유 대원">
      <Action id="prevCrew" label="이전 대원" doit={() => select(members.at(index - 1)!.id)}>
        <ChevronLeft />
      </Action>
      {members.map(({ id }) => (
        <Action
          key={id}
          id={'crew' + id}
          label={crew[id].name}
          aria-pressed={id === selected.id}
          doit={() => select(id)}
        >
          <Portrait id={id} />
        </Action>
      ))}
      <Action
        id="nextCrew"
        label="다음 대원"
        doit={() => select(members[(index + 1) % members.length].id)}
      >
        <ChevronRight />
      </Action>
    </nav>
  )
}
export function Dossier() {
  const { s } = useSession()
  const { g } = s,
    m = who(s),
    c = crew[m.id],
    hero = m.id,
    en = g.settings.english
  const [callsign, SkillIcon] = insignia[hero]
  const isLead = g.profile.lead === hero,
    equipped = gear.filter((_, i) => g.equipment[i] === hero)
  const limit = cap(m.rank),
    ready = m.lv === limit && !m.rank
  const visit = (page: number) => () => go(s, page, { hero })
  return (
    <>
      <div className="print" key={hero}>
        <span aria-hidden className="watermark">
          {code('', hero + 1)}
        </span>
        <div className="serial rail-code" aria-hidden>
          EL / {code('P-', hero + 1)} <i /> {callsign}
        </div>
        <Portrait id={hero} full />
      </div>
      <CrewStrip />
      <div className="dossier" aria-live="polite">
        <div className="file-name flex items-end justify-between">
          <div>
            <div className="flex items-center gap-3">
              <span className="rail-code">{code('EL-P', hero + 1)}</span>
              {c.team}　/　{c.role}
            </div>
            <h2>
              {c.name}
              <span>{callsign}</span>
            </h2>
          </div>
          <Action
            id="assign"
            disabled={isLead}
            doit={() => {
              assignLead(s)
            }}
          >
            {isLead ? <BadgeCheck /> : <Pin />}
            {isLead ? (en ? 'On duty' : '대표 대원') : en ? 'Set lead' : '대표 지정'}
          </Action>
        </div>
        <div className="readings">
          <div className="grade">
            <span className="rail-code">LV</span>
            <b>{code('', m.lv)}</b>
            <span>/ {code('', limit)}</span>
            <meter min="0" max={limit} value={m.lv} aria-label="레벨" />
          </div>
          <dl>
            <div>
              <dt>
                <Swords />
                {en ? 'ATK' : '공격력'}
              </dt>
              <dd>{power(m, g.equipment)}</dd>
            </div>
            <div>
              <dt>
                <HeartPulse />
                {en ? 'HP' : '체력'}
              </dt>
              <dd>{health(m.lv)}</dd>
            </div>
          </dl>
        </div>
        <div className="management">
          <Action id="to10" doit={visit(10)}>
            <SkillIcon />
            <span>
              <b>
                {c.skill}　Lv.{m.skill}
              </b>
              <span>
                {c.effect} {potency(hero, m.skill)}
                {units[hero]}
              </span>
            </span>
            <span className="ml-auto">{en ? 'Skill' : '스킬 강화'}</span>
            <ChevronRight />
          </Action>
          <Action id="to11" doit={visit(11)}>
            <Shirt />
            장비 관리
            <span className="ml-auto rail-code">
              {equipped.length}/{slotCount}
            </span>
            <ChevronRight />
          </Action>
          <Action id="to13" doit={visit(13)}>
            <Heart />
            호감도<span className="ml-auto rail-code">{m.bond}</span>
            <ChevronRight />
          </Action>
        </div>
        <div className="training">
          <Action id="to9" className={ready ? 'priority' : ''} doit={visit(9)}>
            <ChevronsUp />
            돌파{m.rank > 0 && <BadgeCheck />}
          </Action>
          <Action id="to8" className={m.lv < limit ? 'priority' : ''} doit={visit(8)}>
            <ArrowUp />
            레벨 업<ChevronRight className="ml-auto" />
          </Action>
        </div>
      </div>
    </>
  )
}
