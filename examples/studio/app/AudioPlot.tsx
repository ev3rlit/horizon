import { useState } from 'react'
import { ArrowLeft, LocateFixed, Repeat2, Volume2 } from 'lucide-react'
import type { AudioGraphReview } from '../../../packages/engine/src/review'
import type { SourceSpan } from '../../../packages/engine/src/authoring'
import { MediaRows } from './MediaTimeline'

type Go = (at: SourceSpan) => void
type Controls = AudioGraphReview['controls']
type Levels = Readonly<Record<string, number>>
type Bus = AudioGraphReview['buses'][number]
type Output = AudioGraphReview['output']

const labels = { gain: '게인', lowpass: '저역 통과', pan: '좌우 위치' }
const short = (v: number) => Number(v.toPrecision(7)).toString()
const midpoint = ({ min, max }: Controls[number]['range']) => min + (max - min) / 2

function ControlPanel({
  controls,
  go,
  apply,
}: {
  controls: Controls
  go: Go
  apply: (values: Levels) => void
}) {
  const [draft, edit] = useState(() => controls.map((c) => String(c.value ?? midpoint(c.range))))
  if (!controls.length) return null
  const bad = controls.findIndex(
    ({ range }, i) =>
      !(draft[i].trim() && Number(draft[i]) >= range.min && Number(draft[i]) <= range.max),
  )
  const changed = controls.some((c, i) => Number(draft[i]) !== (c.value ?? midpoint(c.range)))
  const complete = controls[0].value !== undefined
  const update = (index: number, v: string) => edit((values) => values.with(index, v))
  return (
    <>
      <MediaRows label="제어값" items={controls}>
        {({ id, range, source }, i) => (
          <div className="bus-control" key={id}>
            <button type="button" aria-label={id + ' 제어 정의'} onClick={() => go(source)}>
              {id}
              <LocateFixed />
            </button>
            <small>
              {range.min} – {range.max}
              {range.unit === 'Hz' ? ' Hz' : ''}
            </small>
            <input
              type="range"
              min={range.min}
              max={range.max}
              step="any"
              aria-label={id + ' 범위'}
              value={draft[i] || midpoint(range)}
              onChange={(e) => update(i, e.target.value)}
            />
            <input
              type="number"
              min={range.min}
              max={range.max}
              step="any"
              aria-label={id + ' 목표값'}
              value={draft[i]}
              required
              aria-invalid={i === bad}
              onChange={(e) => update(i, e.target.value)}
            />
          </div>
        )}
      </MediaRows>
      <dd className="source-packages bus-test">
        {bad >= 0 ? (
          <small data-control-error role="alert">
            {controls[bad].id} 범위 확인
          </small>
        ) : (
          <small data-control-status>
            {changed ? '변경 중' : complete ? '검사 완료' : '범위 중앙값'}
          </small>
        )}
        <button
          type="button"
          disabled={bad >= 0 || (!changed && complete)}
          onClick={() => apply(Object.fromEntries(controls.map((c, i) => [c.id, Number(draft[i])])))}
        >
          제어값 검사
        </button>
      </dd>
    </>
  )
}

function Inputs({ id, links, go }: { id: string; links: Output['inputs']; go: Go }) {
  return (
    <div className="bus-inputs">
      <ArrowLeft />
      {links.map((link) => (
        <button
          type="button"
          key={link.id}
          aria-label={id + ' 입력 ' + link.id}
          onClick={() => go(link.source)}
        >
          {link.id}
        </button>
      ))}
    </div>
  )
}

function Route({ bus, controls, go }: { bus: Bus; controls: Controls; go: Go }) {
  const { id, input } = bus
  return (
    <section className="bus-route" aria-label={id + ' 신호 경로'}>
      <header>
        <button type="button" aria-label={id + ' 버스 정의'} onClick={() => go(bus.source)}>
          {id}
        </button>
        {input.kind === 'mix' ? (
          <Inputs id={id} links={input.inputs} go={go} />
        ) : (
          <button
            type="button"
            aria-label={id + ' 음원 ' + input.asset + (input.loop ? ' 반복' : ' 한 번')}
            onClick={() => go(input.source)}
          >
            {input.loop && <Repeat2 />}
            {input.asset}
          </button>
        )}
      </header>
      {bus.stages.map((stage, i) => {
        const { kind, value } = stage
        const label = labels[kind]
        const control = value.kind === 'control' ? controls[value.slot] : undefined
        const level = value.kind === 'constant' ? value.value : control?.value
        return (
          <div className="bus-stage" key={i}>
            <button
              type="button"
              aria-label={id + ' ' + label + ' 단계 ' + (i + 1)}
              onClick={() => go(stage.source)}
            >
              {label}
              {kind === 'lowpass' && <small>{stage.resonanceDb} dB</small>}
            </button>
            <button type="button" aria-label={id + ' ' + label + ' 값'} onClick={() => go(value.source)}>
              {control?.id}
              {level !== undefined && (
                <strong data-audio-target={control?.id} title={String(level)}>
                  {short(level)}
                  {kind === 'lowpass' ? ' Hz' : ''}
                </strong>
              )}
              {value.kind === 'control' && value.tau > 0 && (
                <small>τ {short(value.tau * 1000)} ms</small>
              )}
            </button>
          </div>
        )
      })}
    </section>
  )
}

export function AudioPlot({
  graph,
  go,
  apply,
}: {
  graph: AudioGraphReview
  go: Go
  apply: (levels: Levels) => void
}) {
  const { output, controls } = graph
  return (
    <>
      <dt>그래프</dt>
      <dd>{graph.id}</dd>
      <dt>녹음</dt>
      <dd>{graph.assets.length}개</dd>
      <ControlPanel controls={controls} go={go} apply={apply} />
      <MediaRows label="신호 경로" items={graph.buses}>
        {(bus) => <Route key={bus.id} bus={bus} controls={controls} go={go} />}
      </MediaRows>
      <dt className="source-packages media-section">최종 출력</dt>
      <dd className="source-packages media-rows">
        <section className="bus-route bus-output">
          <header>
            <button
              type="button"
              aria-label={output.id + ' 출력 정의'}
              onClick={() => go(output.source)}
            >
              <Volume2 />
              {output.id}
            </button>
            <Inputs id={output.id} links={output.inputs} go={go} />
          </header>
          <div className="bus-envelope">
            <strong>게인 {output.gain}</strong>
            <small>
              시작 {short(output.attack * 1000)} ms · 종료 {short(output.release * 1000)} ms
            </small>
          </div>
        </section>
      </dd>
      <MediaRows label="출력에 연결되지 않은 버스" items={graph.unused}>
        {(bus) => (
          <button
            type="button"
            className="media-route"
            key={bus.id}
            aria-label={bus.id + ' 미사용 버스'}
            onClick={() => go(bus.source)}
          >
            <b>{bus.id}</b>
            <LocateFixed />
          </button>
        )}
      </MediaRows>
    </>
  )
}
