import { useMemo, useState } from 'react'
import { Activity, GitBranch, Plus, X } from 'lucide-react'
import {
  timeline,
  channelValue as sample,
  type Channel,
  type Score,
} from '../../../packages/engine/src/composition/frame'
import type { Studio } from './controller'
import type { World } from '../../../packages/engine/src/world'
import type { GameGraph } from '../../../packages/engine/src/composition/plan'
import { timecode, frameTime } from '../../../packages/engine/src/shot'
import { RuleEditor } from './RuleEditor'

const labels: Record<Channel, string> = {
  'environment.clouds': '구름량',
  'environment.haze': '대기 밀도',
  'environment.azimuth': '방위각',
  'environment.elevation': '태양 고도',
  'render.bloom': '블룸',
  'render.exposure': '노출',
}
const number = (value: number) => Number(value.toFixed(3)).toString()
function signalGraph(graph: GameGraph, source?: string) {
  const dependencies = new Set(source ? [source] : [])
  const nodes = graph.nodes
    .slice()
    .reverse()
    .filter((node) => {
      if (!dependencies.has(node.id)) return false
      for (const input of node.inputs) dependencies.add(input)
      return node.id !== '$time'
    })
    .reverse()
  const rows = new Map(nodes.map(({ id }, i) => [id, i]))
  const edges = nodes.flatMap(({ inputs }, to) =>
    inputs.flatMap((id) => {
      const from = rows.get(id)
      return from === undefined ? [] : [{ from, to }]
    }),
  )
  if (source) edges.push({ from: rows.get(source)!, to: nodes.length })
  return { dependencies, nodes, edges }
}
function Curve({
  s,
  world,
  score,
  channel,
  value,
}: {
  s: Studio
  world: World
  score: Score
  channel: Channel
  value: number
}) {
  const { duration, time } = s.engine.clock
  // An independent clock prevents scrubbing/preview from consuming live rolls.
  const plot = useMemo(() => {
    const run = timeline(score, world.seed)
    const values = Array.from({ length: 121 }, (_, i) =>
      sample(run.sample(world, duration * (i / 120)), channel),
    )
    const base = sample(world, channel)
    const lo = Math.min(...values),
      hi = Math.max(...values)
    const y = (value: number) => (hi === lo ? 34 : 59 - ((value - lo) / (hi - lo)) * 50)
    const path = values.map((v, i) => (i ? 'L' : 'M') + 2 * i + ' ' + y(v)).join(' ')
    return {
      path,
      lo,
      hi,
      y,
      peak:
        values.indexOf(values.reduce((a, b) => (Math.abs(a - base) >= Math.abs(b - base) ? a : b))) /
        120,
    }
  }, [score, world, duration, channel])
  const x = (240 * time) / duration
  const dot = plot.y(value)
  return (
    <div className="signal-chart">
      <div className="signal-row">
        <span>{labels[channel]}</span>
        <output>{timecode(time)}</output>
      </div>
      <div className="signal-plot">
        <svg viewBox="0 0 240 68" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 9H240M0 34H240M0 59H240M60 0V68M120 0V68M180 0V68" stroke="#34383f" />
          <path d={plot.path + 'V68H0Z'} fill="currentColor" opacity=".1" />
          <path d={plot.path} fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d={`M${x} 0V68`} stroke="#e3e6e9" />
          {score.inputs?.map(({ at }, i) => (
            <path key={i} d={`M${(240 * at) / duration - 3} 1h6l-3 5Z`} fill="#fff" />
          ))}
          <circle cx={x} cy={dot} r="3" fill="#fff" />
        </svg>
        <input
          type="range"
          aria-label="합성 그래프 시각"
          min={0}
          max={s.lastFrame}
          step={1}
          value={s.frameNumber}
          onChange={(e) => s.seekFrame(e.currentTarget.valueAsNumber)}
        />
      </div>
      <div className="signal-row">
        <small>
          {number(plot.lo)} – {number(plot.hi)}
        </small>
        <button onClick={() => s.seek(duration * plot.peak)}>최대 변화로 이동</button>
      </div>
    </div>
  )
}

export function CompositionPanel({ s }: { s: Studio }) {
  const [selection, select] = useState<Channel>()
  const world = s.engine.world!
  const score = world.simulation
  const state = s.engine.inspectSimulation()
  const selected = state?.bindings.find((b) => b.channel === selection) ?? state?.bindings[0]
  const graph = state?.graph
  const signals = useMemo(() => graph && signalGraph(graph, selected?.source), [graph, selected?.source])
  if (!score || !state || !signals)
    return (
      <section>
        <p>이 월드에는 연결된 시뮬레이션이 없습니다.</p>
      </section>
    )
  const { nodes, edges, dependencies } = signals
  const enabled = score.enabled !== false
  const intensity = score.intensity ?? 1
  const frame = enabled ? state.preview : world
  const events = new Map<string, string>()
  for (const { trigger } of state.graph.rules)
    if (trigger.kind === 'event') events.set(trigger.name, trigger.label ?? trigger.name)
  return (
    <div className="composition">
      <section>
        <h3>
          <Activity /> 시간에 따른 변화
        </h3>
        <label className="pass">
          시뮬레이션 적용
          <input
            type="checkbox"
            checked={enabled}
            onChange={() =>
              s.change((w) => {
                w.simulation!.enabled = !enabled
              })
            }
          />
        </label>
        <label className="slider">
          <span>변화 강도</span>
          <output>{Math.round(intensity * 100)}%</output>
          <input
            type="range"
            aria-label="변화 강도"
            min={0}
            max={2}
            step={0.01}
            value={intensity}
            style={{ '--progress': intensity * 50 + '%' } as React.CSSProperties}
            onChange={(e) => {
              const value = e.currentTarget.valueAsNumber
              s.change((w) => {
                w.simulation!.intensity = value
              }, 'simulation.intensity')
            }}
          />
        </label>
        {selected && (
          <Curve
            s={s}
            world={world}
            score={score}
            channel={selected.channel}
            value={sample(state.preview, selected.channel)}
          />
        )}
        {events.size > 0 && (
          <div className="cue-editor">
            {[...events].map(([event, label]) => (
              <button
                key={event}
                className="line"
                disabled={
                  !enabled ||
                  s.engine.clock.time >= s.engine.clock.duration ||
                  (score.inputs?.length ?? 0) >= 4096
                }
                onClick={() => {
                  const at = Math.min(s.engine.clock.duration, frameTime(s.frameNumber))
                  s.change((w) => {
                    const inputs = (w.simulation!.inputs ??= [])
                    inputs.push({ at, event })
                    inputs.sort((a, b) => a.at - b.at)
                  })
                }}
              >
                <Plus />
                {label} 추가
              </button>
            ))}
            {score.inputs?.map(({ at, event }, i) => (
              <div className="signal-row" key={i}>
                <button onClick={() => s.seek(at)}>
                  <output>{timecode(at)}</output>
                  {events.get(event)}
                </button>
                <button
                  className="icon"
                  aria-label={timecode(at) + ' 이벤트 삭제'}
                  onClick={() =>
                    s.change((w) => {
                      const score = w.simulation!
                      score.inputs!.splice(i, 1)
                      if (!score.inputs!.length) delete score.inputs
                    })
                  }
                >
                  <X />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
      <section>
        <h3>
          <GitBranch /> 출력 채널
        </h3>
        <div className="signal-list">
          <div>
            <span>속성</span>
            <span>기본값</span>
            <span>현재값</span>
          </div>
          {state.bindings.map(({ channel }) => (
            <button
              key={channel}
              aria-pressed={selected?.channel === channel}
              onClick={() => select(channel)}
            >
              <span>{labels[channel]}</span>
              <small>{number(sample(world, channel))}</small>
              <output>{number(sample(frame, channel))}</output>
            </button>
          ))}
        </div>
        {selected?.channel === 'render.bloom' && world.render.bloom === 0 && (
          <p>블룸 기본값이 0이면 날씨가 변해도 블룸이 꺼진 상태로 유지됩니다.</p>
        )}
        {selected && (
          <div className="signal-graph">
            <svg width="24" height={26 * (nodes.length + 1)} fill="none" aria-hidden="true">
              {edges.map(({ from, to }) => {
                const y = from * 26 + 13,
                  end = to * 26 + 13,
                  x = Math.max(1, 16 - 5 * (to - from))
                return (
                  <path
                    key={from + '-' + to}
                    d={`M20 ${y} C${x} ${y} ${x} ${end} 20 ${end}`}
                    stroke="#66737e"
                  />
                )
              })}
              {nodes.map(({ id }, i) => (
                <circle key={id} cx="20" cy={i * 26 + 13} r="2.5" fill="#95a2ae" />
              ))}
              <circle cx="20" cy={nodes.length * 26 + 13} r="3" fill="var(--accent)" />
            </svg>
            <ol className="signal-path" aria-label="신호 경로">
              {nodes.map((node) => (
                <li key={node.id}>
                  <span title={node.id}>{node.id}</span>
                  <output>{node.id in state.values ? number(state.values[node.id]) : '조건'}</output>
                </li>
              ))}
              <li>{selected.channel}</li>
            </ol>
          </div>
        )}
        {!enabled && <p>기본값으로 표시 중입니다. 그래프는 적용했을 때의 변화를 보여 줍니다.</p>}
      </section>
      <RuleEditor s={s} graph={state.graph} dependencies={dependencies} />
    </div>
  )
}
