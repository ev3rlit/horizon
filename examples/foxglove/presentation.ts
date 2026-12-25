import { channel, clip, compileClip, keyframe, track } from '../../packages/engine/src/animation'
import { seconds } from '../../packages/engine/src/chrono/units'
import { ref } from '../../packages/engine/src/composition/dsl'
import { EngineFault } from '../../packages/engine/src/result'
import { bindings } from '../../packages/engine/src/ui/bindings'
import { readUI, stateValue } from '../../packages/engine/src/ui/schema'
import { quantity } from '../../packages/engine/src/units'
import {
  appearance,
  compileVfx,
  particles,
  stationary,
  vfx,
  type VfxPlan,
} from '../../packages/engine/src/vfx'
import type { Run, Effect } from './game'
import { plan } from './rules'

const stat = (name: string) => stateValue(ref('Fox', name))
export const vitals = readUI([
  {
    kind: 'panel',
    id: 'status',
    anchor: 'top-left',
    children: [
      ...['level', 'hp', 'capacity', 'kills', 'wave', 'frame', 'streak', 'cooldown'].map((id) => ({
        kind: 'text',
        id,
        value: stat(id),
      })),
      { kind: 'progress', id: 'healthRatio', label: '체력', value: stat('healthRatio') },
      { kind: 'progress', id: 'progress', label: '경험치', value: stat('progress') },
    ],
  },
])
const project = bindings(vitals, plan)
export const hudValues = (s: Run) => project(undefined, s.stats.run).values

// Sample independent angular phases before applying the fox's gait to its joints.
const phase = (speed: number) =>
  track(
    'rad',
    keyframe(seconds(0), quantity('rad', 0)),
    keyframe(seconds(86400), quantity('rad', 86400 * speed)),
  )
export const gait = compileClip(
  clip(
    channel('stride', phase(16)),
    channel('breath', phase(3.5)),
    channel('tail', phase(5)),
    channel('cape', phase(6)),
  ),
)
export function animateFox(time: number, walking: boolean) {
  const sample = gait.read(time % 86400)
  if (!sample.ok) throw new EngineFault(sample.error)
  const p = sample.value
  const stride = walking ? Math.sin(p.stride.value) : 0
  return {
    stride,
    bob: Math.abs(stride) * 0.1 + 0.036 * Math.sin(p.breath.value),
    tail: 0.76 + Math.sin(p.tail.value) * 0.32,
    cape: -0.64 + Math.sin(p.cape.value) * 0.25,
  }
}

// One pulse controls all of a burst's custom spiral instances.
const colors = {
  chain: '#fff295',
  block: '#98ffc9',
  comet: '#ff7541',
  hurt: '#ff482b',
  spark: '#fffabc',
  heal: '#9aff6d',
  burst: '#ffb9fe',
  slam: '#ff4e2e',
  nova: '#ce97ff',
  dash: '#5dfff6',
  level: '#ffdf60',
} satisfies Partial<Record<Effect['kind'], string>>
export const flashes = new Map<Effect['kind'], VfxPlan>()
for (const [kind, color] of Object.entries(colors)) {
  const end = seconds(kind === 'level' ? 0.68 : 0.4)
  const size = track('m', keyframe(seconds(0), quantity('m', 0.076)), keyframe(end, quantity('m', 0)))
  const fade = track(
    'normalized',
    keyframe(seconds(0), quantity('normalized', 1)),
    keyframe(end, quantity('normalized', 0)),
  )
  flashes.set(
    kind as Effect['kind'],
    compileVfx(vfx(kind, particles('pulse', stationary(), appearance('glow', color, size, fade)))),
  )
}
