import { Mail, Send, ArrowRight } from 'lucide-react'
import { B, Link, Portrait, Resource, s, Tabs } from './host'
import { crew, gear, potency, power, units } from './content'
import { ask, back, current, go, popup, top, who } from './model'
import { quantity } from './economy'
import { owned, pool } from './collection'
export function Reveal() {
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
        <B
          className="primary"
          id="next"
          doit={() => {
            if (i + 1 < s.g.last.length) w.tab = i + 1
            else back(s)
          }}
        >
          다음
          <ArrowRight />
        </B>
        <B id="skip" doit={() => back(s)}>
          건너뛰기
        </B>
      </div>
    </div>
  )
}
export function Collection() {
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
            <B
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
            </B>
            <B id="one" doit={() => draw(1)}>
              1회 · 1장
            </B>
            <B className="primary" id="five" doit={() => draw(5)}>
              <Send />
              5회 · 5장
            </B>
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
            <B key={i} id={'draw' + i} className="card" doit={() => go(s, 7, { hero: id })}>
              <Portrait id={id} />
              <strong>
                {crew[id].name}
                <small>{fresh ? '신규' : '인장 +1'}</small>
              </strong>
            </B>
          ))}
        </div>
        <div className="row">
          <B id="again" doit={() => draw(1)}>
            추가 모집 · 1장
          </B>
          <B className="primary" doit={() => back(s)}>
            모집으로 복귀
          </B>
        </div>
      </div>
    )
  if (r.page === 12)
    return (
      <div className="flow roster">
        <div className="row">
          <Tabs list={['해안 우편국', '등대 우편국']} />
          <strong>수집률 {g.crew.filter((a) => Math.floor(a.id / 4) === tab).length}/4</strong>
          <B id="journal" doit={() => go(s, 25, { filter: 'personal' })}>
            개인 편지
          </B>
        </div>
        <div className="grid grid-cols-4 gap-3">
          {crew.slice(tab * 4, tab * 4 + 4).map((c) => (
            <B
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
            </B>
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
              <B doit={() => go(s, 8, { hero: m.id }, true)}>레벨 업으로</B>
            ) : (
              <B
                className="primary"
                disabled={!!m.rank}
                id="rank"
                doit={() => ask(s, '기념 우표 2개로 돌파할까요?', { op: 'rank' })}
              >
                {m.rank ? '최대 단계' : '돌파하기'}
              </B>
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
              <B
                id="upgrade"
                className="primary"
                disabled={m.skill === 3}
                doit={() =>
                  ask(s, '교본 ' + m.skill + '개 · ' + x.skill + ' Lv.' + level, { op: 'skill' })
                }
              >
                {m.skill === 3 ? '최대 단계' : '강화 · 교본 ' + m.skill + '개'}
              </B>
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
                <B
                  key={name}
                  id={'equip' + i}
                  doit={() => ask(s, name + ' · ' + action + '할까요?', { op: 'gear', index: i })}
                >
                  {name} +{amount}　{action}　→{' '}
                  {power(m, g.equipment) - (gear[old]?.[2] ?? 0) + (owner === m.id ? 0 : amount)}
                </B>
              )
            })}
          </>
        ) : (
          <>
            <p>호감도 {m.bond}　·　2부터 개인 편지가 도착해요.</p>
            <div className="row">
              {(['tea', 'flower'] as const).map((k, i) => (
                <B key={k} id={k} className={gift === k ? 'on' : ''} doit={() => (r.item = k)}>
                  {i ? '압화' : '홍차'} +{i + 1}　× {g.bag[k]}
                </B>
              ))}
            </div>
            <B id="give" className="primary" doit={() => quantity(s, { op: 'gift', item: gift })}>
              선물하기
            </B>
            {letter && (
              <B
                doit={() => {
                  letter.read = true
                  go(s, 25, { mail: letter.id })
                }}
              >
                개인 편지 읽기
              </B>
            )}
          </>
        )}
      </div>
    </div>
  )
}
export function RecruitLinks() {
  return (
    <>
      <Link to={21}>모집으로</Link>
      <B doit={() => go(s, 24, { tab: 1 })}>인장 교환</B>
    </>
  )
}
