import { useEffect, useRef, useState, useMemo } from 'react'
import { Crosshair, LocateFixed, RotateCcw, Route, StepForward } from 'lucide-react'
import type { ControllerReview, DeclarationText } from '../../../packages/engine/src/review'
import type { SourceSpan } from '../../../packages/engine/src/authoring'
import { ControllerMap } from './ControllerMap'
import { initialRoute, type Spot } from './controller-plane'
import { MediaRows } from './MediaTimeline'
import { review } from './review-task'
import './controller-plot.css'

type Path = NonNullable<ControllerReview['movement']>
type Message = { code: string; reason: string; related?: SourceSpan }
type Props = { scene: ControllerReview; doc: DeclarationText; go: (span: SourceSpan) => void }
const ends = ['출발', '목표']
const states = { arrived: '도착', slid: '미끄러짐', blocked: '정지', limit: '방향 전환 한도' }
const verbs = { add: '추가', replace: '교체', remove: '삭제' }
const number = (n: number) => Number(n.toPrecision(6)).toString()
const fields = (p: Spot) => [String(p.x), String(p.z)]

export function ControllerPlot({ scene, doc, go }: Props) {
  const unit = scene.space.unit
  // Keep the contact distinguishable from the wall after translating
  // the scene. The shortened display must not erase the clearance.
  const coordinate = (n: number) => {
    const shown = number(n)
    return Math.abs(Number(shown) - n) <= scene.radius.value * 1e-4 ? shown : String(n)
  }
  const pair = (p: Spot) => coordinate(p.x) + ', ' + coordinate(p.z)
  const start = () => initialRoute(scene).flatMap(fields)
  const [input, edit] = useState(start)
  const [pick, choose] = useState(0)
  const [path, display] = useState<Path>()
  const [failure, reject] = useState<Message>()
  const [busy, loading] = useState(false)
  const active = useRef<AbortController | null>(null)
  const route = useMemo(
    () =>
      input.some((v) => v.trim() === '' || !Number.isFinite(Number(v)))
        ? undefined
        : [0, 2].map((i) => ({ x: Number(input[i]), z: Number(input[i + 1]) })),
    [input],
  )
  const contacts = useMemo(
    () =>
      path?.legs.flatMap(({ hit }, i) => hit?.contacts.map((c) => ({ ...c, leg: i + 1 })) ?? []) ?? [],
    [path],
  )
  const [focus, highlight] = useState<string>()
  const selected = focus ?? contacts[0]?.id
  useEffect(() => () => active.current?.abort(), [])
  function update(values: string[]) {
    active.current?.abort()
    active.current = null
    loading(false)
    display(undefined)
    reject(undefined)
    highlight(undefined)
    edit(values)
  }
  function place(p: Spot) {
    const next = input.slice()
    next.splice(2 * pick, 2, ...fields(p))
    update(next)
    choose(1 - pick)
  }
  async function inspect() {
    if (!route) return
    active.current?.abort()
    const current = (active.current = new AbortController())
    loading(true)
    display(undefined)
    reject(undefined)
    highlight(undefined)
    const [from, to] = route.map((p) => ({ ...p, space: scene.space }))
    const result = await review({ ...doc, move: { from, to } }, current.signal)
    if (current.signal.aborted || active.current !== current) return
    active.current = null
    loading(false)
    if (!result.ok)
      return reject({
        code: result.error.code,
        reason: result.error.message ?? '경로를 검사할 수 없습니다.',
      })
    const answer = result.value
    if (!answer.ok) {
      const { code, context } = answer.error
      const reason =
        code === 'controller.overlap'
          ? '출발점이 ' + String(context.id) + '에 겹칩니다. 출발점을 옮겨 주세요.'
          : code === 'controller.precision'
            ? '더 작은 좌표나 큰 반경으로 확인해 주세요.'
            : code === 'controller.extent'
              ? '좌표는 ±10¹² 이내여야 합니다.'
              : (answer.error.message ?? '입력한 좌표를 확인해 주세요.')
      if (typeof context.id === 'string') highlight(context.id)
      if (code === 'controller.overlap') choose(0)
      return reject({ code, reason, related: answer.locations[0] })
    }
    display(answer.controller?.movement)
  }
  return (
    <>
      <dt>반경 · {scene.space.id}</dt>
      <dd>
        {number(scene.radius.value)} {unit} ·{' '}
        {scene.response.kind === 'stop' ? '정지' : '미끄러짐 ' + scene.response.limit + '회'}
      </dd>
      <dd className="source-packages course">
        <ControllerMap scene={scene} route={route} path={path} activeId={selected} select={place} />
        <div className="course-heading">
          <small>
            <Crosshair aria-hidden />
            {ends[pick]}점 선택
          </small>
          <button
            type="button"
            onClick={() => {
              update(start())
              choose(0)
            }}
          >
            <RotateCcw aria-hidden />
            초기화
          </button>
        </div>
        {ends.map((name, i) => (
          <div className="course-input" key={name}>
            <button
              type="button"
              aria-pressed={pick === i}
              aria-label={name + '점 선택'}
              onClick={() => choose(i)}
            >
              {name}
            </button>
            {['X', 'Z'].map((axis, a) => {
              const index = i * 2 + a
              return (
                <label key={axis}>
                  {axis}
                  <input
                    type="number"
                    step="any"
                    aria-label={name + ' ' + axis}
                    value={input[index]}
                    aria-invalid={!input[index].trim()}
                    onFocus={() => choose(i)}
                    onChange={(e) => update(input.map((v, k) => (k === index ? e.target.value : v)))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && route && !busy) {
                        e.preventDefault()
                        void inspect()
                      }
                    }}
                  />
                </label>
              )
            })}
          </div>
        ))}
        <div className="course-actions" aria-live="polite">
          <small>
            {!route
              ? '좌표를 모두 입력하세요.'
              : path
                ? states[path.state] + ' · ' + number(path.distance) + ' ' + unit
                : '점선은 요청 경로입니다.'}
          </small>
          <button type="button" disabled={!route || busy} onClick={() => void inspect()}>
            <Route aria-hidden />
            {busy ? '검사 중' : '경로 검사'}
          </button>
        </div>
        {failure && (
          <div className="course-error" role="alert">
            <b>{failure.reason}</b>
            <code>{failure.code}</code>
            {failure.related && (
              <button type="button" onClick={() => go(failure.related!)}>
                <LocateFixed aria-hidden />
                원문
              </button>
            )}
          </div>
        )}
        {path && (
          <div className="course-result" aria-live="polite" data-travel-state={path.state}>
            <div>
              최종 위치{' '}
              <strong title={fields(path.position).join(', ')}>
                {pair(path.position)} {unit}
              </strong>
            </div>
            <button
              type="button"
              onClick={() => {
                update([...fields(path.position), ...input.slice(2)])
                choose(1)
              }}
            >
              <StepForward aria-hidden />
              여기서 출발
            </button>
          </div>
        )}
      </dd>
      <MediaRows label="접촉" items={contacts}>
        {({ id, normal, point, leg, source }, i) => (
          <button
            key={i}
            className="course-contact"
            type="button"
            data-active={id === selected}
            onClick={() => {
              highlight(id)
              go(source)
            }}
            aria-label={leg + '구간 ' + id + ' 접촉 원문'}
          >
            <b>
              {leg} · {id}
            </b>
            <small title={fields(point).join(', ')}>{pair(point)}</small>
            <LocateFixed aria-hidden />
            <small>
              법선 {number(normal[0])}, {number(normal[1])}
            </small>
          </button>
        )}
      </MediaRows>
      <MediaRows label="장애물 편집" items={scene.steps}>
        {({ id, kind, source, previous }, i) => (
          <div key={i} className="course-edit">
            <button
              type="button"
              aria-label={id + ' ' + verbs[kind] + ' 원문'}
              onClick={() => {
                highlight(id)
                go(source)
              }}
            >
              <LocateFixed aria-hidden />
              {id} · {verbs[kind]}
            </button>
            {previous && (
              <button type="button" aria-label={id + ' 이전 원문'} onClick={() => go(previous)}>
                이전
              </button>
            )}
          </div>
        )}
      </MediaRows>
    </>
  )
}
