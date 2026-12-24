import { presentation } from 'everlight-engine/gameplay'
import type { Cue } from './battle'
import type { Element } from './spell'

export const modes = {
  tactical: ['전술', '체력과 실드, 공격 방향과 위험 범위를 선명하게 표시합니다.'],
  cinematic: ['시네마틱', '마법의 빛과 궤적, 발동 순간을 풍부하게 표현합니다.'],
  focus: ['마법사 집중', '체력바나 초상화를 누르면 해당 마법사의 분열과 연쇄까지 강조합니다.'],
  element: ['원소 집중', '선택한 원소가 포함된 주문을 강조합니다.'],
  analysis: ['분석', '피해·회복·흡수량을 합산하고 연쇄 경로를 오래 표시합니다.'],
} as const
export type Mode = keyof typeof modes
export type Observation = { mode: Mode; element: Element; adaptive: boolean; actor: number }

export const policy = presentation.define({
  weights: { missiles: 1, fields: 2, zones: 2, cues: 0.36 },
  start: 12,
  end: 148,
  layers: {
    unit: { priority: 100, minimum: 1 },
    health: { priority: 100, minimum: 1 },
    danger: { priority: 92, minimum: 1 },
    skill: { priority: 90, minimum: 0.85 },
    shield: { priority: 80, minimum: 0.7 },
    link: { priority: 72, minimum: 0.58 },
    core: { priority: 60, minimum: 1 },
    impact: { priority: 50, minimum: 0.32 },
    trail: { priority: 20, minimum: 0 },
    particle: { priority: 10, minimum: 0 },
    bloom: { priority: 5, minimum: 0.06 },
    number: { priority: 4, minimum: 0.18 },
  },
})
const cueLayer = {
  fall: 'skill',
  skill: 'skill',
  burst: 'danger',
  pulse: 'danger',
  ward: 'shield',
  clash: 'shield',
  beam: 'link',
  link: 'link',
  hit: 'impact',
  heal: 'impact',
  cast: 'particle',
  split: 'link',
} as const

type Metrics = Record<keyof typeof policy.weights, number>
export function plan(view: Observation, metrics: Metrics, calm: boolean) {
  const lod = presentation.evaluate(policy, metrics, view.adaptive)
  const cinematic = view.mode === 'cinematic',
    analysis = view.mode === 'analysis'
  const particles = calm ? 0 : lod.intensity('particle') * (cinematic ? 1 : analysis ? 0.22 : 0.45)
  const trail = Math.round(lod.intensity('trail') * (calm ? 2 : cinematic ? 12 : 6))
  function matches(source: number, elements: readonly Element[]) {
    return view.mode === 'focus'
      ? view.actor === source
      : view.mode !== 'element' || elements.includes(view.element)
  }
  return {
    ...lod,
    matches,
    analysis,
    cinematic,
    particles,
    trail,
    glow: lod.intensity('bloom') * (cinematic ? 0.84 : analysis ? 0.2 : 0.41),
    labels: Math.ceil(lod.intensity('number') * (analysis ? 24 : cinematic ? 4 : 9)),
    cues<T extends Cue>(recent: readonly T[]) {
      return lod.select(recent, (c) => cueLayer[c.kind], Math.round(42 + lod.intensity('impact') * 106))
    },
  }
}

export type VisualPlan = ReturnType<typeof plan>
