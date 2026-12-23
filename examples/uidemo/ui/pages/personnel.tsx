import { Search } from 'lucide-react'
import { Action, Link, Resource } from '../features/actions'
import { Portrait } from '../entities/media'

import { useSession } from '../features/session'
import { current, go, back, selectParty, who, price, cap, reviewLevel, missing } from '../../model'
import { crew, power, health } from '../../content'
export function Personnel() {
  const { s } = useSession()
  const { g } = s,
    r = current(s),
    m = who(s),
    hero = m.id,
    c = crew[hero],
    attack = power(m, g.equipment)
  if (r.page === 6) {
    const all = g.crew.filter(
      ({ id }) => crew[id].name.includes(r.search ?? '') && (!r.filter || crew[id].role === r.filter),
    )
    if (r.sort) all.sort((a, b) => b.lv - a.lv)
    return (
      <div className="flow roster">
        <div className="row">
          <label>
            <Search />
            <input
              placeholder="이름 검색"
              value={r.search ?? ''}
              onChange={(e) => (r.search = e.target.value)}
            />
          </label>
          <select aria-label="역할" value={r.filter ?? ''} onChange={(e) => (r.filter = e.target.value)}>
            <option value="">모든 역할</option>
            {crew.map((x) => (
              <option key={x.id}>{x.role}</option>
            ))}
          </select>
          <Action id="sort" doit={() => (r.sort = !r.sort)}>
            {r.sort ? '레벨순' : '획득순'}
          </Action>
          {r.slot === undefined ? (
            <Link to={12}>도감 {g.crew.length}/8</Link>
          ) : (
            <strong>{r.slot + 1}번 자리 교체</strong>
          )}
        </div>
        <div className="grid grid-cols-4 gap-4">
          {all.map((x) => (
            <Action
              key={x.id}
              id={'hero' + x.id}
              className="card"
              doit={() => {
                if (r.slot !== undefined) {
                  selectParty(s, r.slot, x.id)
                  back(s)
                } else go(s, 7, { hero: x.id })
              }}
            >
              <Portrait id={x.id} />
              <strong>
                {crew[x.id].name}
                <small>
                  Lv.{x.lv}　{crew[x.id].role}
                </small>
              </strong>
            </Action>
          ))}
        </div>
        {!all.length && (
          <Action
            doit={() => {
              r.search = ''
              r.filter = ''
            }}
          >
            일치하는 대원이 없어요 · 조건 해제
          </Action>
        )}
      </div>
    )
  }
  const target = r.goal ?? m.lv,
    bill = price(m.lv, target)
  return (
    <div className="split">
      <div className="poster">
        <Portrait id={hero} full />
      </div>
      <div className="sheet flow">
        <div className="row">
          <small>
            {c.team} / {c.role} {m.rank ? '✦ 돌파' : ''}
          </small>
        </div>
        <h2>
          {c.name}{' '}
          <span>
            Lv.{m.lv} / {cap(m.rank)}
          </span>
        </h2>

        <div className="row">
          <strong>목표 Lv.{target}</strong>
          <input
            aria-label="목표 레벨"
            type="range"
            min={Math.min(m.lv + 1, cap(m.rank))}
            max={cap(m.rank)}
            value={target}
            onChange={(e) => (r.goal = +e.target.value)}
          />
        </div>
        <p>
          공격력 {attack} → {power({ ...m, lv: target }, g.equipment)}　·　체력 {health(m.lv)} →{' '}
          {health(target)}
        </p>
        <div className="row">
          <Resource item="ink" /> / {bill.ink}
          <Resource item="coin" /> / {bill.coin}
        </div>
        {target === m.lv ? (
          <p>레벨 상한에 도달했습니다.</p>
        ) : (
          <Action id="train" variant="primary" doit={() => reviewLevel(s)}>
            {missing(g, bill).length ? '재료 부족 · 획득처' : '강화하기'}
          </Action>
        )}
      </div>
    </div>
  )
}
