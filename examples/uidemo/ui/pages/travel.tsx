import { projectMarker } from 'everlight-engine/ui'
import { ArrowRight, Lock, Pause, Play, Shield, FastForward, TrainFront, RotateCcw } from 'lucide-react'
import { Action, Link, Tabs } from '../features/actions'
import { Portrait, src } from '../entities/media'

import { useSession } from '../features/session'
import { crew, chapters, stations, describe, enemies, power } from '../../content'
import {
  nav,
  current,
  go,
  station,
  unlocked,
  selectParty,
  launch,
  popup,
  ask,
  finish,
  back,
} from '../../model'
export function Travel() {
  const { s, act } = useSession()
  const r = current(s),
    { g } = s,
    stage = r.stage ?? 0,
    a = stations[stage],
    bill = a.cost
  const total = g.party.reduce(
    (n, id) =>
      n +
      power(
        g.crew.find((m) => m.id === id)!,
        g.equipment,
      ),
    0,
  )
  const result = g.result
  switch (r.page) {
    case 14:
      return (
        <div className="map sheet">
          <div className="row">
            <Tabs list={chapters} />
            <strong>{g.cleared} / 6 역</strong>
          </div>
          <div className="route">
            {stations.slice((r.tab ?? 0) * 3, (r.tab ?? 0) * 3 + 3).map((x) => (
              <Action
                key={x.id}
                id={'stop' + x.id}
                variant={r.selection === x.id ? 'selected' : 'normal'}
                doit={() => {
                  r.selection = x.id
                  station(s, x.id)
                }}
              >
                <b>{x.number}</b>
                {x.name}
                <small>
                  {g.cleared > x.id ? (
                    '✓ 배달 완료'
                  ) : unlocked(g, x.id) ? (
                    x.boss ? (
                      'BOSS'
                    ) : (
                      '출격 가능'
                    )
                  ) : (
                    <>
                      <Lock /> 이전 역 필요
                    </>
                  )}
                </small>
              </Action>
            ))}
          </div>
          <Action id="free" doit={() => station(s, 6)}>
            <TrainFront />
            무료 훈련 · 승차권 +3
          </Action>
        </div>
      )
    case 15:
      return (
        <div className="split">
          <div className="poster">
            <img className="enemy" src={src('enemy' + a.foes[0])} />
          </div>
          <div className="sheet flow">
            <small>
              {a.number}　{a.boss ? 'BOSS' : ''}
            </small>
            <h2>{a.name}</h2>
            <p>{a.foes.map((i) => enemies[i]).join(' · ')}</p>
            <p className="red">
              광역 {a.hit}
              {a.armor ? ' · 장갑 ' + a.armor : ''}
              {a.curse ? ' · 약화' : ''} · 예고 중 보호막 사용
            </p>
            {stage < 6 && (
              <p>
                첫 배달 추가　{describe(a.first)} {stage < g.cleared ? '✓' : ''}
              </p>
            )}
            <p>반복　{describe(a.repeat)}</p>
            {!unlocked(g, stage) ? (
              <Action doit={() => back(s)}>이전 역 배달 후 해제</Action>
            ) : (
              <Action variant="primary" id="party" doit={() => go(s, 16, { stage })}>
                편성하기 · 승차권 {bill}
                <ArrowRight />
              </Action>
            )}
          </div>
        </div>
      )
    case 16:
    case 17:
      return (
        <div className="flow sheet">
          <div className="row">
            <h3>
              {a.number}　{a.name}
            </h3>
            <span className="relative">
              <Action
                id="power"
                aria-describedby="formula"
                className="hint"
                doit={() =>
                  popup(s, 3, { message: '전투력은 세 대원의 장비와 레벨을 반영한 공격력 합계입니다.' })
                }
              >
                전투력 {total} ⓘ
              </Action>
              <span id="formula" data-ui="U08" role="tooltip">
                세 대원의 공격력 합계
              </span>
            </span>
          </div>
          <div className="flex gap-4 justify-center">
            {g.party.map((id, i) => (
              <Action
                key={id}
                id={'slot' + i}
                className="member"
                disabled={r.page === 17}
                draggable={r.page === 16}
                onDragStart={(e) => e.dataTransfer.setData('text/plain', String(id))}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  const value = e.dataTransfer.getData('text/plain')
                  if (r.page === 16 && g.party.map(String).includes(value))
                    act(() => selectParty(s, i, +value))
                }}
                doit={() => go(s, 6, { slot: i })}
              >
                <Portrait id={id} />
                <span>
                  {crew[id].name}
                  <small>
                    {crew[id].role} · {crew[id].skill}
                  </small>
                </span>
              </Action>
            ))}
          </div>
          {r.page === 16 ? (
            <>
              <p>대원을 눌러 교체하거나 끌어서 자리를 바꾸세요.</p>
              <Action variant="primary" id="ready" doit={() => go(s, 17, { stage })}>
                출격 준비
                <ArrowRight />
              </Action>
            </>
          ) : (
            <>
              <p>
                승차권 {g.bag.ticket} → {Math.max(0, g.bag.ticket - bill)}　·　패배하거나 퇴장해도
                소모됩니다.
              </p>
              <Action
                variant="primary"
                id="launch"
                doit={() => {
                  if (launch(s)) popup(s, 14)
                }}
              >
                출격 확정 <TrainFront />
              </Action>
            </>
          )}
        </div>
      )
    case 18:
      return <Field />
    case 19:
      return (
        <div className="sheet flow narrow">
          <h2>일시정지</h2>
          <p>
            ×{g.fight!.speed}　자동 스킬 {g.fight!.auto ? '켜짐' : '꺼짐'}
          </p>
          <Action id="resume" variant="primary" doit={() => nav.back(s.h)}>
            <Play />
            재개
          </Action>
          <Link to={5}>설정</Link>
          <Action
            doit={() =>
              ask(
                s,
                '기존 보상 없이 승차권 ' + stations[g.fight!.stage].cost + '장을 다시 사용합니다.',
                { op: 'restart' },
              )
            }
          >
            재시작
          </Action>
          <Action
            id="retire"
            doit={() =>
              ask(s, '보상 없이 퇴장합니다. 사용한 승차권은 돌아오지 않아요.', { op: 'retire' })
            }
          >
            퇴장
          </Action>
        </div>
      )
    case 20:
      return (
        <div className="sheet result flow">
          <small>
            {a.name}　/　{a.number}
          </small>
          {result!.win && (
            <div className="seal" aria-hidden="true">
              ARRIVED
              <br />
              {a.number}
            </div>
          )}
          <h2>{result!.win ? '배달 완료' : '배달 실패'}</h2>
          {result!.win ? (
            <>
              <strong className="red tracking-widest">
                {'★'.repeat(result!.stars)}
                {'☆'.repeat(3 - result!.stars)}
              </strong>
              <p>국장 경험치 +10　·　{describe(result!.loot)}</p>
              <Action doit={() => popup(s, 6, { lines: [describe(result!.loot), '국장 경험치 +10'] })}>
                지급 내역
              </Action>
            </>
          ) : (
            <>
              <p>{result!.reason} · 보호막과 자동 사용을 확인하세요.</p>
              <Action id="retry" doit={() => finish(s, true)}>
                <RotateCcw />
                재도전 · 승차권 {bill}
              </Action>
            </>
          )}
          <div className="row">
            <Link to={26}>임무</Link>
            <Action
              variant="primary"
              id="return"
              doit={() => {
                finish(s)
                popup(s, 14)
              }}
            >
              {s.h.pages.some((e) => e.route.page === 8)
                ? '육성으로 복귀'
                : s.h.pages.some((e) => e.route.page === 14)
                  ? '역 상세로 복귀'
                  : '이전 화면으로'}
              <ArrowRight />
            </Action>
          </div>
        </div>
      )
  }
}
export function Field() {
  const { s } = useSession()
  const e = s.engine!,
    f = s.g.fight!,
    a = stations[f.stage],
    units = e.view(),
    camera = s.g.settings.reduced ? 0 : Math.sin(f.tick / 6) * 0.025
  return (
    <div className="field">
      <div className="battlebar row">
        <strong>
          {a.number}　{a.name}
        </strong>
        <span>{(30 - f.tick / 4).toFixed(1)} s</span>
        <Action
          id="auto"
          doit={() => {
            f.auto = !f.auto
          }}
        >
          자동 {f.auto ? 'ON' : 'OFF'}
        </Action>
        <Action
          id="speed"
          doit={() => {
            f.speed = f.speed === 1 ? 2 : 1
          }}
        >
          <FastForward />×{f.speed}
        </Action>
        <Action label="일시정지" id="pause" doit={() => go(s, 19)}>
          <Pause />
        </Action>
      </div>
      {e.warning() && (
        <div className="warning">
          <Shield /> 광역 충격 · 전원　{((16 - (f.tick % 20)) / 4).toFixed(2)}s
        </div>
      )}
      {units.map(({ i, hp, max, effects, hit }) => {
        if (!hp) return null
        const ally = i < 3,
          foe = a.foes[i - 3],
          name = ally ? crew[f.team[i].id].name : enemies[foe]
        const xy = projectMarker([[-0.76, -0.49, -0.22, 0.32, 0.7][i] - camera, -0.44, 0, 1], {
          left: 0,
          top: 0,
          width: 100,
          height: 100,
        })
        return (
          xy && (
            <div
              className={
                'actor ' + (ally ? 'ally' : 'mob') + (effects.includes('보호') ? ' guarded' : '')
              }
              key={i}
              data-unit={i}
              style={{ left: xy.x + '%', top: xy.y + '%' }}
            >
              <div className="plate">
                {name}　{hp}
                <progress value={hp} max={max} />
                <em>{effects.join(' ')}</em>
                {hit && hit.delta !== 0 && (
                  <b key={hit.tick}>
                    {hit.delta > 0 ? '+' : ''}
                    {hit.delta}
                  </b>
                )}
              </div>
              <img
                className={hit?.delta && hit.delta < 0 ? 'struck' : ''}
                data-sprite={ally ? f.team[i].id : undefined}
                key={hit?.tick}
                src={src(ally ? 'battle' + f.team[i].id : 'enemy' + foe)}
              />
            </div>
          )
        )
      })}
      {units.map(
        (u) =>
          u.hp > 0 &&
          u.hit?.tick === f.tick &&
          u.hit.delta < 0 && (
            <i
              aria-hidden
              key={u.i + '-' + f.tick}
              className={u.i >= 3 ? 'bolt' : 'bolt counter'}
              style={{ left: 50 + 50 * ([-0.76, -0.49, -0.22, 0.32, 0.7][u.i] - camera) + '%' }}
            />
          ),
      )}
      <div className="skills">
        {f.team.map(({ id, skill }, i) => (
          <Action
            key={i}
            id={'skill' + i}
            disabled={units[i].cd > 0 || !units[i].hp}
            doit={() => e.trigger(i)}
          >
            <Portrait id={id} />
            <span>
              {crew[id].skill} · {skill}
              <small>
                {!units[i].hp ? '탈진' : units[i].cd ? units[i].cd.toFixed(2) + 's' : crew[id].effect}
              </small>
            </span>
          </Action>
        ))}
      </div>
    </div>
  )
}
