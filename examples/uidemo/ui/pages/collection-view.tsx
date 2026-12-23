import { Mail, Send, ArrowRight } from 'lucide-react'
import { Action, Link, Tabs, Resource } from '../features/actions'
import { Portrait } from '../entities/media'

import { useSession } from '../features/session'
import { crew, gear, potency, power, units } from '../../content'
import { ask, back, current, go, popup, top, who } from '../../model'
import { quantity } from '../../economy'
import { owned, pool } from '../../collection'
export function Reveal() {
  const { s } = useSession()
  const w = top(s),
    i = w.tab ?? 0,
    x = s.g.last[i]
  return (
    <div className="reveal sheet split">
      <div className="poster">
        <Portrait id={x.id} full />
      </div>
      <div className="flow">
        <small>
          <Mail />　{String(i + 1).padStart(2, '0')} / {s.g.last.length}
        </small>
        <h2>
          {crew[x.id].name} <span>{crew[x.id].role}</span>
        </h2>
        <strong className="red">{x.fresh ? '새 대원' : '중복 · 인장 +1'}</strong>
        <p>{crew[x.id].line}</p>
        <Action
          variant="primary"
          id="next"
          doit={() => {
            if (i + 1 < s.g.last.length) w.tab = i + 1
            else back(s)
          }}
        >
          다음
          <ArrowRight />
        </Action>
        <Action id="skip" doit={() => back(s)}>
          건너뛰기
        </Action>
      </div>
    </div>
  )
}
export function Collection() {
  const { s } = useSession()
  const { g } = s,
    r = current(s),
    m = who(s),
    x = crew[m.id],
    tab = r.tab ?? 0
  const draw = (n: number) => ask(s, '초대장 ' + n + '장을 사용해 모집할까요?', { op: 'draw', n })
  if (r.page === 21) {
    const candidates = pool(g)
    return (
      <div className="split">
        <div className="poster">
          <Portrait id={candidates[0].id} full />
        </div>
        <div className="sheet flow">
          <div className="row">
            <h2>동료 모집</h2>
            <Resource item="invite" />
          </div>
          <p>{candidates.map((c) => c.name).join(' · ')}</p>
          <p>
            각 {100 / candidates.length}%　·　첫 1회 미보유 보장
            <br />
            이후 8명 각 12.5% · 중복 시 인장 1개
          </p>
          <div className="row">
            <Action
              id="history"
              doit={() =>
                popup(s, 3, {
                  message: '모집 기록',
                  lines: g.history.length
                    ? g.history
                        .map(
                          (a, i) =>
                            i + 1 + '　' + crew[a.id].name + ' · ' + (a.fresh ? '신규' : '인장 +1'),
                        )
                        .reverse()
                    : ['모집한 대원이 없어요.'],
                })
              }
            >
              모집 기록
            </Action>
            <Action id="one" doit={() => draw(1)}>
              1회 · 1장
            </Action>
            <Action variant="primary" id="five" doit={() => draw(5)}>
              <Send />
              5회 · 5장
            </Action>
          </div>
        </div>
      </div>
    )
  }
  if (r.page === 22)
    return (
      <div className="sheet flow">
        <h3>도착한 편지　/　{g.last.length}</h3>
        <div className="flex justify-center gap-3">
          {g.last.map(({ id, fresh }, i) => (
            <Action key={i} id={'draw' + i} className="card" doit={() => go(s, 7, { hero: id })}>
              <Portrait id={id} />
              <strong>
                {crew[id].name}
                <small>{fresh ? '신규' : '인장 +1'}</small>
              </strong>
            </Action>
          ))}
        </div>
        <div className="row">
          <Action id="again" doit={() => draw(1)}>
            추가 모집 · 1장
          </Action>
          <Action variant="primary" doit={() => back(s)}>
            모집으로 복귀
          </Action>
        </div>
      </div>
    )
  if (r.page === 12)
    return (
      <div className="flow roster">
        <div className="row">
          <Tabs list={['해안 우편국', '등대 우편국']} />
          <strong>수집률 {g.crew.filter((a) => Math.floor(a.id / 4) === tab).length}/4</strong>
          <Action id="journal" doit={() => go(s, 25, { filter: 'personal' })}>
            개인 편지
          </Action>
        </div>
        <div className="grid grid-cols-4 gap-3">
          {crew.slice(tab * 4, tab * 4 + 4).map((c) => (
            <Action
              key={c.id}
              className={'card ' + (!owned(g, c.id) ? 'locked' : '')}
              id={'book' + c.id}
              doit={() =>
                owned(g, c.id)
                  ? go(s, 7, { hero: c.id })
                  : popup(s, 4, { message: c.name + ' 획득처', hero: c.id })
              }
            >
              <Portrait id={c.id} />
              <strong>
                {c.name}
                <small>{owned(g, c.id) ? c.role : '미보유 · 획득처'}</small>
              </strong>
            </Action>
          ))}
        </div>
      </div>
    )
  const level = Math.min(3, m.skill + 1),
    gift = r.item === 'flower' ? 'flower' : 'tea',
    letter = g.mail.find((a) => a.id === 'bond' + m.id)
  return (
    <div className="split">
      <div className="poster">
        <Portrait id={m.id} full />
      </div>
      <div className="sheet flow">
        <small>
          {x.team}　/　{x.role}
        </small>
        <h2>
          {x.name} <span>Lv.{m.lv}</span>
        </h2>
        {r.page === 9 ? (
          <>
            <p>{m.rank ? '✦ 돌파 완료 · 상한 Lv.10' : '필요 Lv.5　·　상한 Lv.5 → 10'}</p>
            <div className="row">
              <Resource item="stamp" />
              기념 우표 2개
            </div>
            {m.lv < 5 ? (
              <Action doit={() => go(s, 8, { hero: m.id }, true)}>레벨 업으로</Action>
            ) : (
              <Action
                variant="primary"
                disabled={!!m.rank}
                id="rank"
                doit={() => ask(s, '기념 우표 2개로 돌파할까요?', { op: 'rank' })}
              >
                {m.rank ? '최대 단계' : '돌파하기'}
              </Action>
            )}
          </>
        ) : r.page === 10 ? (
          <>
            <h3>
              {x.skill} Lv.{m.skill}
            </h3>
            <p>
              {x.effect}　{potency(x.id, m.skill)}
              {units[x.id]} → {potency(x.id, level)}
              {units[x.id]}
            </p>
            <div className="row">
              <Resource item="book" />
              <Action
                id="upgrade"
                variant="primary"
                disabled={m.skill === 3}
                doit={() =>
                  ask(s, '교본 ' + m.skill + '개 · ' + x.skill + ' Lv.' + level, { op: 'skill' })
                }
              >
                {m.skill === 3 ? '최대 단계' : '강화 · 교본 ' + m.skill + '개'}
              </Action>
            </div>
          </>
        ) : r.page === 11 ? (
          <>
            <div className="row">
              <Tabs list={['장신구', '제복']} />
              공격력 {power(m, g.equipment)}
            </div>
            {gear.map(([name, slot, amount], i) => {
              if (i >> 1 !== tab) return null
              const owner = g.equipment[i],
                other = owner !== -1 && owner !== m.id
              const action = owner === m.id ? '해제' : other ? crew[owner].name + '에게서 이전' : '장착'
              const old = gear.findIndex((a, j) => a[1] === slot && g.equipment[j] === m.id)
              return (
                <Action
                  key={name}
                  id={'equip' + i}
                  doit={() => ask(s, name + ' · ' + action + '할까요?', { op: 'gear', index: i })}
                >
                  {name} +{amount}　{action}　→{' '}
                  {power(m, g.equipment) - (gear[old]?.[2] ?? 0) + (owner === m.id ? 0 : amount)}
                </Action>
              )
            })}
          </>
        ) : (
          <>
            <p>호감도 {m.bond}　·　2부터 개인 편지가 도착해요.</p>
            <div className="row">
              {(['tea', 'flower'] as const).map((k, i) => (
                <Action
                  key={k}
                  id={k}
                  variant={gift === k ? 'selected' : 'normal'}
                  doit={() => (r.item = k)}
                >
                  {i ? '압화' : '홍차'} +{i + 1}　× {g.bag[k]}
                </Action>
              ))}
            </div>
            <Action id="give" variant="primary" doit={() => quantity(s, { op: 'gift', item: gift })}>
              선물하기
            </Action>
            {letter && (
              <Action
                doit={() => {
                  letter.read = true
                  go(s, 25, { mail: letter.id })
                }}
              >
                개인 편지 읽기
              </Action>
            )}
          </>
        )}
      </div>
    </div>
  )
}
export function RecruitLinks() {
  const { s } = useSession()
  return (
    <>
      <Link to={21}>모집으로</Link>
      <Action doit={() => go(s, 24, { tab: 1 })}>인장 교환</Action>
    </>
  )
}
