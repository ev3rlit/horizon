import {
  ArrowUp,
  BadgeCheck,
  ChevronRight,
  ChevronsUp,
  Heart,
  Pin,
  Shirt,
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
import { go, who, cap, code, assignLead } from '../../model'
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

import { CrewStrip } from '../widgets/CrewStrip'
import { useDesign } from '../entities/design'
export function Dossier() {
  const { s } = useSession()
  const { Stats } = useDesign().components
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
        <Stats
          level={m.lv}
          limit={limit}
          attack={power(m, g.equipment)}
          hp={health(m.lv)}
          english={en}
        />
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
