import { useDesign } from '../entities/design'
import { Collection, Reveal, RecruitLinks } from '../pages/collection-view'
import { collect } from '../../collection'
import { Office, Quantity } from '../pages/office'
import { purchase } from '../../economy'
import { useEffect, useRef } from 'react'
import { SessionContext } from '../features/session'
import { Dossier } from '../pages/dossier'
import type { Host } from './host'
import {
  PanelsTopLeft,
  ArrowRight,
  House,
  ChevronLeft,
  Settings,
  TrainFront,
  Mail,
  Shield,
  Stamp,
} from 'lucide-react'
import { Action, Link, Resource } from '../features/actions'
import { Portrait } from '../entities/media'

import { Journal } from '../shared/Journal'
import { useSession } from '../features/session'
import {
  current,
  top,
  back,
  nav,
  go,
  pages,
  letters,
  ask,
  popup,
  approve,
  station,
  sources,
  type Screen,
} from '../../model'
import { crew, stations, items, usage } from '../../content'
import { Travel } from '../pages/travel'
import { Personnel } from '../pages/personnel'
import { Lobby } from '../pages/lobby'
type Entry = { openCanvas?: () => void }
function Title({ openCanvas }: Entry) {
  const { s, saved, load, fresh } = useSession()
  return (
    <div className="title">
      <small>
        <Mail />
        　E V E R L I G H T　 /　 0 1
      </small>
      <h1>
        Everlight<span>UI Demo</span>
      </h1>
      <div className="flex gap-3">
        {saved && (
          <Action id="continue" variant="primary" doit={load}>
            이어하기
            <ArrowRight />
          </Action>
        )}
        <Action
          id="new"
          variant={saved ? 'normal' : 'primary'}
          doit={() =>
            saved ? ask(s, '현재 저장 기록을 지우고 새로 시작할까요?', { op: 'reset' }) : fresh()
          }
        >
          새 게임
          <ArrowRight />
        </Action>
        <Link to={5}>
          <Settings />
          설정
        </Link>
      </div>
      {openCanvas && (
        <button type="button" className="btn open-board" id="openCanvas" onClick={openCanvas}>
          <PanelsTopLeft />
          UI 캔버스
        </button>
      )}
    </div>
  )
}
function Dialog({ w }: { w: Screen }) {
  const { s, fresh } = useSession()
  const key = nav.top(s.h).key,
    item = w.item,
    close = () => back(s)
  if (w.id === 'U07') return <Reveal />
  if (w.layer === 'transition')
    return (
      <div className="transitionView">
        <TrainFront />
        {w.id === 'U11' ? '기록 불러오는 중' : '다음 정거장'}
      </div>
    )
  if (w.id === 'U13')
    return (
      <div className="tutorial" style={{ left: 24 + 26 * s.g.party.indexOf(1) + '%' }}>
        <div className="flow">
          <h3>광역 충격이 다가옵니다</h3>
          <p>충격 직전에 단비의 우산을 펼쳐 모두를 보호하세요.</p>
          <Action
            id="shield"
            variant="primary"
            doit={() => {
              close()
              s.engine?.trigger(s.g.party.indexOf(1))
            }}
          >
            <Shield />
            우산 아래
          </Action>
          <Action id="skip" doit={close}>
            건너뛰기
          </Action>
        </div>
      </div>
    )
  return (
    <div className="sheet dialog flow">
      <small>
        <Stamp />
        　EVERLIGHT　/　POST
      </small>
      <h3>
        {w.message ??
          (w.id === 'U06'
            ? '수령 완료'
            : w.id === 'U12'
              ? crew[s.g.profile.lead].name
              : item
                ? items[item]
                : '')}
      </h3>
      {w.id === 'U01' ? (
        <div className="row">
          <Action id="cancel" doit={close}>
            취소
          </Action>
          <Action
            id="confirm"
            variant="primary"
            doit={() =>
              approve(s, key, (o) => {
                if (o.op === 'reset') {
                  fresh()
                  return true
                }
                if (o.op === 'buy') return purchase(s, o.index!, o.n!)
                return collect(s, o)
              })
            }
          >
            확인
          </Action>
        </div>
      ) : (
        <>
          {w.id === 'U03' && w.lines && <Journal lines={w.lines} />}
          {w.id === 'U04' && w.hero !== undefined && <RecruitLinks />}
          {w.id === 'U05' && <Quantity w={w} />}
          {w.id === 'U04' &&
            !item &&
            current(s).profile &&
            s.g.crew.map((m) => (
              <Action
                key={m.id}
                id={'pick' + m.id}
                doit={() => {
                  current(s).profile!.lead = m.id
                  close()
                }}
              >
                <Portrait id={m.id} />
                {crew[m.id].name}
              </Action>
            ))}
          {w.id === 'U03' && (item === 'tea' || item === 'flower') && (
            <Action doit={() => go(s, 13, { hero: s.g.profile.lead, item })}>대표 대원에게 선물</Action>
          )}
          {w.id === 'U04' && item === 'seal' && <Link to={21}>중복 모집으로 획득</Link>}
          {w.id === 'U06' && w.lines?.map((x, i) => <p key={i}>{x}</p>)}
          {w.id === 'U12' && (
            <>
              <p>{w.lines![w.tab ?? 0]}</p>
              <Action
                doit={() => {
                  if (w.tab) close()
                  else w.tab = 1
                }}
              >
                다음
              </Action>
            </>
          )}
          {item && w.id === 'U04' && ['ink', 'book', 'tea', 'stamp', 'flower'].includes(item) && (
            <Link to={24}>상점에서 구매</Link>
          )}
          {item && w.id === 'U03' && (
            <p>
              {usage[item]} · 보유 {s.g.bag[item]}개
            </p>
          )}
          {item && (w.id === 'U02' || w.id === 'U03') && (
            <Action id="source" variant="primary" doit={() => popup(s, 4, { item })}>
              획득처
            </Action>
          )}
          {item &&
            w.id === 'U04' &&
            sources[item].map((id) => (
              <Action key={id} id={'source' + id} doit={() => station(s, id, item)}>
                {stations[id].number}　{stations[id].name}
                <ArrowRight />
              </Action>
            ))}
          <Action id="close" doit={close}>
            {w.id === 'U12' ? '건너뛰기' : '닫기'}
          </Action>
        </>
      )}
    </div>
  )
}
// Screen registration is separate from popup history and the page stack.
const screens: Record<number, React.ComponentType<Entry>> = {
  1: Title,
  2: Lobby,
  3: Office,
  4: Office,
  5: Office,
  6: Personnel,
  7: Dossier,
  8: Personnel,
  9: Collection,
  10: Collection,
  11: Collection,
  12: Collection,
  13: Collection,
  14: Travel,
  15: Travel,
  16: Travel,
  17: Travel,
  18: Travel,
  19: Travel,
  20: Travel,
  21: Collection,
  22: Collection,
  23: Office,
  24: Office,
  25: Office,
  26: Office,
  27: Office,
  28: Office,
}
export function Game({ host, openCanvas }: { host: Host } & Entry) {
  const { s, act } = host
  const { tokens } = useDesign()
  const renders = useRef(0)
  useEffect(host.install, [host])
  const subs = host.useHost(),
    r = current(s),
    w = top(s),
    id = r.page,
    g = s.g,
    owner = nav.top(s.h)
  const Page = screens[id]
  const plain = [1, 2, 18].includes(id)
  return (
    <SessionContext.Provider value={host}>
      <main
        style={tokens}
        data-screen={r.id}
        data-subs={subs}
        data-render={++renders.current}
        className={
          (id === 2 ? 'signage lobby' : id === 7 ? 'signage crew-file' : 'p' + id) +
          (g.settings.large ? ' large' : '') +
          (g.settings.reduced ? ' reduced' : '') +
          (g.settings.quality ? '' : ' simple') +
          (g.cleared === 6 ? ' dawn' : '')
        }
        onChange={() => act(() => {}, false)}
        onFocus={(e) => {
          if (e.target.dataset.key) owner.focus = e.target.dataset.key
        }}
      >
        <section key={s.h.pages.at(-1)!.key} data-active={w === r} inert={w !== r}>
          {!plain && (
            <header className="row">
              <div className="flex gap-3 items-center">
                {id !== 19 && (
                  <Action label="뒤로" id="back" doit={() => back(s)}>
                    <ChevronLeft />
                  </Action>
                )}
                <h3>{g.settings.english ? letters[id - 1] : pages[id]}</h3>
                <small>{g.settings.english ? pages[id] : letters[id - 1]}</small>
              </div>
              {!g.fight && s.h.pages[0].route.page !== 1 && (
                <div className={id === 7 ? 'rail-tools flex' : 'flex gap-2'}>
                  <Resource item="ticket" />
                  <Resource item="coin" />
                  <Action label="홈" id="home" doit={() => go(s, 2)}>
                    <House />
                  </Action>
                </div>
              )}
            </header>
          )}
          {s.notice && w === r && !g.fight && (
            <div data-ui="U10" className="notice">
              <Action
                id="notice"
                doit={() => {
                  const mail = s.notice
                  s.notice = ''
                  go(s, 25, { mail })
                  g.mail.find((m) => m.id === mail)!.read = true
                }}
              >
                <Mail />새 편지 도착
              </Action>
            </div>
          )}
          <div
            className="content"
            data-scroll
            onScroll={(e) => (s.h.pages.at(-1)!.scroll = e.currentTarget.scrollTop)}
          >
            <Page openCanvas={openCanvas} />
          </div>
        </section>
        {w !== r && (
          <aside key={owner.key} data-active="true" data-ui={w.id} role="dialog" aria-modal="true">
            <Dialog w={w} />
          </aside>
        )}
        {s.toast && <output data-ui="U09">{s.toast}</output>}
        {s.error && <output role="alert">{s.error} 다음 조작 시 재시도합니다.</output>}
      </main>
    </SessionContext.Provider>
  )
}
