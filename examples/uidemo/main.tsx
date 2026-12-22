import { Collection, Reveal, RecruitLinks } from './collection-view'
import { collect } from './collection'
import { Office, MenuLinks, Quantity } from './office'
import { purchase } from './economy'
import { createRoot } from 'react-dom/client'
import {
  ArrowRight,
  House,
  ChevronLeft,
  Settings,
  TrainFront,
  Mail,
  Send,
  Users,
  Shield,
  Stamp,
} from 'lucide-react'
import {
  Journal,
  s,
  B,
  saved,
  load,
  fresh,
  useHost,
  install,
  Link,
  Portrait,
  Resource,
  act,
} from './host'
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
  counts,
  type Screen,
} from './model'
import { crew, stations, items, usage } from './content'
import { Travel } from './travel'
import { Personnel } from './personnel'
import '@fontsource/cinzel/latin-600.css'
import './style.css'
function Title() {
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
          <B id="continue" className="primary" doit={load}>
            이어하기
            <ArrowRight />
          </B>
        )}
        <B
          id="new"
          className={saved ? '' : 'primary'}
          doit={() =>
            saved ? ask(s, '현재 저장 기록을 지우고 새로 시작할까요?', { op: 'reset' }) : fresh()
          }
        >
          새 게임
          <ArrowRight />
        </B>
        <Link to={5}>
          <Settings />
          설정
        </Link>
      </div>
    </div>
  )
}
function Lobby() {
  const g = s.g,
    p = g.profile,
    c = crew[p.lead],
    mail = counts(g, Date.now())
  return (
    <>
      <div className="lobbytop row">
        <B id="to3" doit={() => go(s, 3)}>
          <Portrait id={c.id} />
          <span>
            {p.name} 국장
            <small>
              {p.badge} · EXP {g.xp}
            </small>
          </span>
        </B>
        <div className="flex gap-2">
          <MenuLinks />
          <Resource item="ticket" />
          <Resource item="coin" />
          <Link to={5}>
            <Settings />
            설정
          </Link>
        </div>
      </div>
      <B
        id="talk"
        className="lead"
        label="대표 대원과 대화"
        doit={() => popup(s, 12, { lines: [c.line, c.letter] })}
      >
        <Portrait id={c.id} full />
      </B>
      <div className="speech">
        <strong>{c.name}</strong>　{c.line}
      </div>
      <div className="dock">
        <div className="flex gap-2">
          <Link to={6}>
            <Users />
            대원
          </Link>
          <Link to={21}>
            <Send />
            모집
          </Link>
          <Link to={25} dot={!!(mail.unread || mail.ready)}>
            <Mail />
            우편함
          </Link>
        </div>
        <Link to={14} cls="primary depart">
          <TrainFront />
          출격
          <ArrowRight />
        </Link>
      </div>
    </>
  )
}
function Dialog({ w }: { w: Screen }) {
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
          <B
            id="shield"
            className="primary"
            doit={() => {
              close()
              s.engine?.trigger(s.g.party.indexOf(1))
            }}
          >
            <Shield />
            우산 아래
          </B>
          <B id="skip" doit={close}>
            건너뛰기
          </B>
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
          <B id="cancel" doit={close}>
            취소
          </B>
          <B
            id="confirm"
            className="primary"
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
          </B>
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
              <B
                key={m.id}
                id={'pick' + m.id}
                doit={() => {
                  current(s).profile!.lead = m.id
                  close()
                }}
              >
                <Portrait id={m.id} />
                {crew[m.id].name}
              </B>
            ))}
          {w.id === 'U03' && (item === 'tea' || item === 'flower') && (
            <B doit={() => go(s, 13, { hero: s.g.profile.lead, item })}>대표 대원에게 선물</B>
          )}
          {w.id === 'U04' && item === 'seal' && <Link to={21}>중복 모집으로 획득</Link>}
          {w.id === 'U06' && w.lines?.map((x, i) => <p key={i}>{x}</p>)}
          {w.id === 'U12' && (
            <>
              <p>{w.lines![w.tab ?? 0]}</p>
              <B
                doit={() => {
                  if (w.tab) close()
                  else w.tab = 1
                }}
              >
                다음
              </B>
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
            <B id="source" className="primary" doit={() => popup(s, 4, { item })}>
              획득처
            </B>
          )}
          {item &&
            w.id === 'U04' &&
            sources[item].map((id) => (
              <B key={id} id={'source' + id} doit={() => station(s, id, item)}>
                {stations[id].number}　{stations[id].name}
                <ArrowRight />
              </B>
            ))}
          <B id="close" doit={close}>
            {w.id === 'U12' ? '건너뛰기' : '닫기'}
          </B>
        </>
      )}
    </div>
  )
}
let renders = 0
function App() {
  const subs = useHost(),
    r = current(s),
    w = top(s),
    id = r.page,
    g = s.g,
    owner = nav.top(s.h)
  const plain = [1, 2, 18].includes(id)
  return (
    <main
      data-screen={r.id}
      data-subs={subs}
      data-render={++renders}
      className={
        'p' +
        id +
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
                <B label="뒤로" id="back" doit={() => back(s)}>
                  <ChevronLeft />
                </B>
              )}
              <h3>{g.settings.english ? letters[id - 1] : pages[id]}</h3>
              <small>{g.settings.english ? pages[id] : letters[id - 1]}</small>
            </div>
            {!g.fight && s.h.pages[0].route.page !== 1 && (
              <div className="flex gap-2">
                <Resource item="ticket" />
                <Resource item="coin" />
                <B label="홈" id="home" doit={() => go(s, 2)}>
                  <House />
                </B>
              </div>
            )}
          </header>
        )}
        {s.notice && w === r && !g.fight && (
          <div data-ui="U10" className="notice">
            <B
              id="notice"
              doit={() => {
                const mail = s.notice
                s.notice = ''
                go(s, 25, { mail })
                g.mail.find((m) => m.id === mail)!.read = true
              }}
            >
              <Mail />새 편지 도착
            </B>
          </div>
        )}
        <div
          className="content"
          data-scroll
          onScroll={(e) => (s.h.pages.at(-1)!.scroll = e.currentTarget.scrollTop)}
        >
          {id === 1 ? (
            <Title />
          ) : id === 2 ? (
            <Lobby />
          ) : id >= 14 && id <= 20 ? (
            <Travel />
          ) : id >= 6 && id <= 8 ? (
            <Personnel />
          ) : (id >= 9 && id <= 13) || id === 21 || id === 22 ? (
            <Collection />
          ) : (
            <Office />
          )}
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
  )
}
const root = createRoot(document.getElementById('root')!)
root.render(<App />)
const dispose = install()
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    root.unmount()
    dispose()
  })
