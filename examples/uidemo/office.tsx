import {
  CalendarDays,
  Gift,
  MailOpen,
  Menu,
  Package,
  ScrollText,
  ShoppingBag,
  Stamp,
  Newspaper,
  ArrowRight,
  Flower2,
} from 'lucide-react'
import { s, B, Portrait, Link, Dot, Tabs, ItemIcon, Resource } from './host'
import { current, go, back, ask, popup, counts, eligible, station, day, type Screen } from './model'
import { crew, items, describe, gear, type Item } from './content'
import {
  missions,
  claim,
  readMail,
  claimMail,
  quantity,
  stock,
  quote,
  maximum,
  reviewQuantity,
  dateKey,
} from './economy'
const format = (t: number) => new Date(t).toISOString().slice(0, 10)
export function officeLinks(g: typeof s.g, now: number) {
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
  const r = current(s)
  return (
    <>
      <B id="menu" aria-expanded={r.tab === 1} label="메뉴" doit={() => (r.tab = r.tab ? 0 : 1)}>
        <Menu />
        {list.some((x) => x[3]) && <Dot />}
      </B>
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
export function Quantity({ w }: { w: Screen }) {
  const n = w.quantity!,
    o = w.order!,
    max = maximum(s.g, o)
  function set(x: number) {
    w.quantity = Math.min(max, Math.max(1, Math.floor(x) || 1))
  }
  return (
    <>
      <div className="row">
        <B id="minus" doit={() => set(n - 1)}>
          −
        </B>
        <input
          className="w-20"
          aria-label="수량"
          type="number"
          min="1"
          max={max}
          value={n}
          onChange={(e) => set(+e.target.value)}
        />
        <B id="plus" doit={() => set(n + 1)}>
          ＋
        </B>
        <B id="max" doit={() => set(max)}>
          최대 {max}
        </B>
      </div>
      {o.op === 'buy' && (
        <p>
          재고 {s.g.stock[o.index!]} · 남을 우편환 {quote(s.g, o.index!, n).after}
        </p>
      )}
      <B id="review" className="primary" disabled={!max || n > max} doit={() => reviewQuantity(s)}>
        수량 확정
      </B>
    </>
  )
}
export function Office() {
  const r = current(s),
    { g } = s,
    now = Date.now(),
    tab = r.tab ?? 0
  if (r.page === 3) {
    const p = r.profile!
    return (
      <div className="split">
        <div className="poster">
          <Portrait id={p.lead} full />
        </div>
        <div className="sheet flow">
          <small>POSTMASTER　/　EXP {g.xp}</small>
          <label>
            국장 이름
            <input id="name" value={p.name} maxLength={12} onChange={(e) => (p.name = e.target.value)} />
          </label>
          <label>
            배지
            <select id="badge" value={p.badge} onChange={(e) => (p.badge = e.target.value)}>
              {['첫차', '별빛 집배원', '파도지기'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <B id="lead" doit={() => popup(s, 4, { message: '대표 대원' })}>
            대표 대원　{crew[p.lead].name}
          </B>
          <B
            className="primary"
            id="apply"
            disabled={!p.name.trim()}
            doit={() => {
              g.profile = { ...p, name: p.name.trim() }
              back(s)
              s.toast = '프로필 저장 완료'
            }}
          >
            저장
          </B>
        </div>
      </div>
    )
  }
  if (r.page === 5) {
    const d = r.draft!
    return (
      <div className="sheet flow options">
        <label>
          음량{' '}
          <input
            aria-label="음량"
            type="range"
            value={d.volume}
            onChange={(e) => (d.volume = +e.target.value)}
          />{' '}
          {d.volume || '음소거'}
        </label>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ['large', '큰 글자'],
              ['quality', '고화질 효과'],
              ['reduced', '동작 줄이기'],
              ['english', '메뉴 언어 · English'],
            ] as const
          ).map(([k, v]) => (
            <B
              key={k}
              id={k}
              aria-pressed={d[k]}
              className={d[k] ? 'on' : ''}
              doit={() => (d[k] = !d[k])}
            >
              {v}　{d[k] ? 'ON' : 'OFF'}
            </B>
          ))}
        </div>
        <div className="row">
          <B
            id="default"
            doit={() => ask(s, '설정을 기본값으로 돌릴까요? 적용하면 저장됩니다.', { op: 'defaults' })}
          >
            기본값 복원
          </B>
          <B doit={() => back(s)}>취소</B>
          <B
            id="apply"
            className="primary"
            doit={() => {
              g.settings = { ...d }
              back(s)
              s.toast = '설정 저장 완료'
            }}
          >
            적용
          </B>
        </div>
      </div>
    )
  }
  if (r.page === 4)
    return (
      <div className="sheet flow narrow">
        <Tabs list={['공지', '이벤트']} />
        <h3>{tab ? '해안선 특별 배달' : '새벽 열차 운행 안내'}</h3>
        <p>
          {tab
            ? '첫 역에서 가져온 잉크를 초대장으로 교환하세요.'
            : '승차권이 부족한 국장님은 노선도의 무료 훈련을 이용하세요. 배달에 성공하면 승차권 세 장을 보내드립니다.'}
        </p>
        {tab ? <Link to={28}>이벤트 보기</Link> : <Link to={14}>노선도</Link>}
      </div>
    )
  if (r.page === 23) {
    const list = (Object.keys(items) as Item[]).filter(
      (k) =>
        (tab === 1 ? ['tea', 'flower'].includes(k) : tab === 0 && !['tea', 'flower'].includes(k)) &&
        items[k].includes(r.search ?? ''),
    )
    if (r.sort) list.sort((a, b) => g.bag[b] - g.bag[a])
    return (
      <div className="sheet flow">
        <div className="row">
          <Tabs list={['재료', '선물', '장비']} />
          <input
            placeholder="물품 검색"
            value={r.search ?? ''}
            onChange={(e) => (r.search = e.target.value)}
          />
          <B doit={() => (r.sort = !r.sort)}>{r.sort ? '수량순' : '기본순'}</B>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {list.map((k) => (
            <B key={k} id={'item' + k} doit={() => popup(s, 3, { item: k })}>
              <ItemIcon item={k} />
              {items[k]} × {g.bag[k]}
            </B>
          ))}
          {tab === 2 &&
            gear.map(
              ([name], i) =>
                name.includes(r.search ?? '') && (
                  <B key={name} doit={() => go(s, 11, { hero: g.profile.lead, tab: i > 1 ? 1 : 0 })}>
                    {name} · 장착
                  </B>
                ),
            )}
        </div>
        {!list.length && tab !== 2 && <B doit={() => (r.search = '')}>검색 초기화</B>}
      </div>
    )
  }
  if (r.page === 24)
    return (
      <div className="sheet flow">
        <div className="row">
          <Tabs list={['우편환 상점', '인장 교환']} />
          <Resource item={tab ? 'seal' : 'coin'} />
        </div>
        {!tab ? (
          <div className="goods grid grid-cols-3 gap-3">
            {stock.map((item, index) => {
              const q = quote(g, index)
              return (
                <B key={item} id={'shop' + index} doit={() => quantity(s, { op: 'buy', item, index })}>
                  <ItemIcon item={item} />
                  <span>
                    {items[item]}
                    <small>
                      우편환 {q.price}　·　{q.reason || '재고 ' + q.left}
                    </small>
                  </span>
                </B>
              )
            })}
          </div>
        ) : (
          <div className="grid grid-cols-4 gap-2">
            {crew.map(
              (x) =>
                !g.crew.some((m) => m.id === x.id) && (
                  <B
                    key={x.id}
                    id={'trade' + x.id}
                    doit={() => ask(s, x.name + ' 영입 · 인장 2개', { op: 'trade', index: x.id })}
                  >
                    <Portrait id={x.id} />
                    {x.name} · 2
                  </B>
                ),
            )}
            {g.crew.length === 8 && <p>모든 대원을 모았어요.</p>}
          </div>
        )}
      </div>
    )
  if (r.page === 25) {
    const { unread, ready } = counts(g, now),
      m = g.mail.find((x) => x.id === r.mail)
    const sorted = g.mail
      .filter((x) => r.filter !== 'personal' || x.hero !== undefined)
      .sort((a, b) =>
        r.sort ? (a.expiry || Infinity) - (b.expiry || Infinity) : a.from.localeCompare(b.from, 'ko'),
      )
    const state = (x: (typeof sorted)[number]) =>
      x.taken
        ? '수령 완료'
        : x.expiry && x.expiry <= now
          ? '만료'
          : eligible(x, now)
            ? '미수령'
            : '첨부 없음'
    return (
      <div className="sheet flow">
        <div className="row">
          <h3>
            미열람 {unread}　·　수령 가능 {ready}
          </h3>
          {r.filter === 'personal' && <B doit={() => (r.filter = '')}>전체 우편 보기</B>}
          <B id="mailSort" doit={() => (r.sort = !r.sort)}>
            {r.sort ? '만료순' : '발신자순'}
          </B>
          <B
            className="primary"
            id="bulk"
            hidden={r.filter === 'personal'}
            disabled={!ready}
            doit={() => claimMail(s, Date.now())}
          >
            일괄 수령
          </B>
        </div>
        <div className="mailbox grid grid-cols-3 gap-4">
          <div className="flow">
            {sorted.map((x) => (
              <B
                key={x.id}
                id={'mail' + x.id}
                className={m === x ? 'on' : ''}
                doit={() => {
                  r.mail = x.id
                  readMail(g, x.id)
                }}
              >
                {x.from}
                <small>
                  {x.read ? '읽음' : '새 편지'} · {state(x)}
                </small>
                {(!x.read || eligible(x, now)) && <Dot />}
              </B>
            ))}
          </div>
          <article className="col-span-2 flow">
            {m ? (
              <>
                <small>
                  FROM　/　{m.from}　<Flower2 />
                </small>
                <p>{m.body}</p>
                <strong>
                  {describe(m.loot)}　{state(m)}
                </strong>
                <div className="row">
                  {eligible(m, now) && (
                    <B id="single" doit={() => claimMail(s, Date.now(), m.id)}>
                      첨부 수령
                    </B>
                  )}
                  {m.station !== undefined && <B doit={() => station(s, m.station!)}>해당 역</B>}
                  {m.hero !== undefined && <B doit={() => go(s, 13, { hero: m.hero })}>호감도</B>}
                  {m.id === 'first' && (
                    <B
                      id="request"
                      doit={() =>
                        popup(s, 12, {
                          message: m.from,
                          lines: [m.body, '첫 열차가 도착하면 편지를 맡길게요.'],
                        })
                      }
                    >
                      의뢰 다시 듣기
                    </B>
                  )}
                </div>
              </>
            ) : (
              <>
                <MailOpen />
                {sorted.length
                  ? '읽을 편지를 골라 주세요.'
                  : '영입이나 호감도 보상으로 개인 편지를 받아 보세요.'}
              </>
            )}
          </article>
        </div>
      </div>
    )
  }
  if (r.page === 26) {
    const list = missions(g, now),
      m = list[tab]
    return (
      <div className="sheet flow narrow">
        <Tabs list={['일일', '주간', '업적']} dots={list.map((x) => x.ready)} />
        <h2>{m.name}</h2>
        <p>
          {m.text} · {Math.min(m.value, m.max)} / {m.max}
        </p>
        <progress max={m.max} value={m.value} />
        <p>{describe(m.loot)}</p>
        {m.done ? (
          '수령 완료'
        ) : m.ready ? (
          <B className="primary" id="claim" doit={() => claim(s, Date.now(), m.key)}>
            보상 수령
          </B>
        ) : (
          <Link to={m.page}>
            바로 가기
            <ArrowRight />
          </Link>
        )}
      </div>
    )
  }
  if (r.page === 27)
    return (
      <div className="sheet flow narrow">
        <CalendarDays />
        <h2>{format(now)}</h2>
        <p>매일 UTC 00시에 소인 한 번 · 우편환 50 / 승차권 1</p>
        <B
          id="stamp"
          disabled={g.attendance >= dateKey(now)}
          className="primary"
          doit={() => claim(s, Date.now(), 'today')}
        >
          <Stamp />
          {g.attendance >= dateKey(now) ? '출석 완료' : '오늘의 소인'}
        </B>
        <small>다음 출석 {format(now + day)} UTC</small>
      </div>
    )
  if (r.page === 28)
    return (
      <div className="sheet flow narrow">
        <small>
          {format(g.eventEnd - 7 * day)} — {new Date(g.eventEnd).toISOString().slice(0, 16)} UTC
        </small>
        <h2>해안선 특별 배달</h2>
        <p>유리 부두를 통과하고 야광 잉크 1개로 초대장 3장을 교환하세요.</p>
        <p>{g.claims.includes('event') ? '교환 완료' : '교환 기록 없음'}</p>
        {now >= g.eventEnd ? (
          '종료된 이벤트'
        ) : (
          <>
            <B id="eventStage" doit={() => station(s, 0)}>
              유리 부두로
            </B>
            <B
              disabled={!g.cleared || g.claims.includes('event') || !g.bag.ink}
              id="exchange"
              doit={() => claim(s, Date.now(), 'event')}
            >
              교환하기
            </B>
          </>
        )}
      </div>
    )
}
