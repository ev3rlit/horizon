import { SlidersHorizontal } from 'lucide-react'
import { percent, seconds } from '../../../packages/engine/src/composition/dsl'
import type { GameGraph } from '../../../packages/engine/src/composition/plan'
import type { Effect, Game, Rule, Trigger } from '../../../packages/engine/src/composition/schema'
import type { Studio } from './controller'
import { Numeric } from './Numeric'

type Source = (game: Game) => Rule
type Effects = (game: Game) => Effect[]
const interval = { min: 0.001, max: 86400, step: 0.01, whole: false }
const amount = { min: -Number.MAX_VALUE, max: Number.MAX_VALUE, step: 0.01, whole: false }

function summary(trigger: Trigger) {
  switch (trigger.kind) {
    case 'event':
      return trigger.label ?? trigger.name
    case 'at':
      return trigger.time + '초에 시작'
    case 'every':
      return trigger.period + '초마다'
    default:
      return '조건이 맞을 때'
  }
}

function effectName(effect: Effect): string {
  if (effect.kind === 'invoke') return '함수 · ' + effect.function
  if ('code' in effect) return effect.kind + ' · ' + effect.code
  if (effect.kind === 'atomic') return '함께 확정'
  if (effect.kind === 'withValue') return '값 공유 · ' + effect.id
  if (effect.kind === 'recover') return '오류 복구'
  if (effect.kind === 'emit') return effect.name
  if (effect.kind === 'wait') return effect.duration + '초 대기'
  if (effect.kind === 'chance') return Number((effect.probability * 100).toFixed(2)) + '%'
  if (effect.kind === 'guard') return '조건'
  if (effect.kind === 'parallel') return '동시 실행'
  if (effect.kind === 'sequence') return '순차 실행'
  if (effect.kind === 'boost') return effect.duration + '초간 보정'
  return effect.target.component
}

// Walk the original effect tree. The editor never tries to reverse-engineer
// compiled closures and never edits one expanded ECS row in isolation.
function EffectInputs({ s, effects }: { s: Studio; effects: Effects }) {
  const source = s.engine.world!.simulation!.game
  return effects(source).map((effect, index) => {
    const write = (next: Effect) =>
      s.change((w) => {
        effects(w.simulation!.game)[index] = next
      })
    const children = (game: Game) => {
      const parent = effects(game)[index]
      return 'effects' in parent ? parent.effects : []
    }
    if ('effects' in effect)
      return (
        <div key={index} className="rule-branch">
          {(effect.kind === 'atomic' || effect.kind === 'recover' || effect.kind === 'withValue') && (
            <small>{effectName(effect)}</small>
          )}
          {effect.kind === 'withValue' && typeof effect.value === 'number' && (
            <Numeric
              name={effect.id}
              value={effect.value}
              range={amount}
              set={(value) => write({ ...effect, value })}
            />
          )}
          {effect.kind === 'chance' && (
            <Numeric
              name="발동 확률"
              value={effect.probability * 100}
              range={{ min: 0, max: 100, step: 1, whole: false }}
              unit="%"
              set={(value) => write({ ...effect, probability: percent(value) })}
            />
          )}
          <EffectInputs s={s} effects={children} />
          {effect.kind === 'recover' &&
            effect.handlers.map((handler, i) => (
              <div key={i} className="rule-branch">
                <small>
                  {handler.kind ?? '오류'} · {handler.code}
                </small>
                <EffectInputs
                  s={s}
                  effects={(game) => {
                    const parent = effects(game)[index]
                    return parent.kind === 'recover' ? parent.handlers[i].effects : []
                  }}
                />
              </div>
            ))}
        </div>
      )
    if ('code' in effect || effect.kind === 'invoke')
      return <small key={index}>{effectName(effect)}</small>
    if ('id' in effect)
      return (
        <small key={index}>
          {effect.kind} · {effect.id}
        </small>
      )
    if (effect.kind === 'wait')
      return (
        <Numeric
          key={index}
          name="대기 시간"
          value={effect.duration}
          unit="초"
          range={interval}
          set={(value) => write({ ...effect, duration: seconds(value) })}
        />
      )
    return (
      <div key={index} className="rule-branch">
        <small>{effect.kind === 'emit' ? '출력 · ' + effect.name : effect.target.component}</small>
        {typeof effect.value === 'number' && (
          <Numeric
            name={effect.kind === 'set' || effect.kind === 'emit' ? '값' : '변화량'}
            value={effect.value}
            range={amount}
            set={(value) => write({ ...effect, value })}
          />
        )}
        {effect.kind === 'boost' && (
          <Numeric
            name="지속 시간"
            value={effect.duration}
            unit="초"
            range={interval}
            set={(value) => write({ ...effect, duration: seconds(value) })}
          />
        )}
      </div>
    )
  })
}

export function RuleEditor({
  s,
  graph,
  dependencies,
}: {
  s: Studio
  graph: GameGraph
  dependencies: Set<string>
}) {
  const game = s.engine.world!.simulation!.game
  // A system rule can be expanded over many entities. Its path stays unique.
  const sources = new Map<string, Source>()
  for (const { path, writes } of graph.rules) {
    if (dependencies.size && !writes.some((name) => dependencies.has(name))) continue
    const [collection, i, , j] = path
    if (collection !== 'entities' && collection !== 'systems') continue
    sources.set(path.join('.'), (g) => g[collection][Number(i)].rules[Number(j)])
  }
  if (!sources.size) return null
  return (
    <section className="rule-editor">
      <h3>
        <SlidersHorizontal /> 연결된 규칙
      </h3>
      {[...sources].map(([key, source]) => {
        const { id, trigger, effects } = source(game)
        const update = (trigger: Trigger) =>
          s.change((w) => {
            source(w.simulation!.game).trigger = trigger
          })
        return (
          <details key={key}>
            <summary title={id ?? key}>
              <span>{summary(trigger)}</span>
              <small>{effectName(effects[0])}</small>
            </summary>
            <div className="rule-branch">
              {trigger.kind === 'at' && (
                <Numeric
                  name="시작 시각"
                  value={trigger.time}
                  unit="초"
                  range={{ ...interval, min: 0 }}
                  set={(value) => update({ ...trigger, time: seconds(value) })}
                />
              )}
              {trigger.kind === 'every' && (
                <Numeric
                  name="반복 간격"
                  value={trigger.period}
                  unit="초"
                  range={interval}
                  set={(value) => update({ ...trigger, period: seconds(value) })}
                />
              )}
              <EffectInputs s={s} effects={(g) => source(g).effects} />
            </div>
          </details>
        )
      })}
    </section>
  )
}
