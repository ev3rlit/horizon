import {
  channel,
  clip,
  compileRig,
  constrain,
  drive,
  joint,
  keyframe,
  offset,
  reach,
  rig,
  skeleton,
  slide,
  space,
  track,
  twoBone,
} from '../../../../packages/engine/src/animation/index.js'
import { seconds } from '../../../../packages/engine/src/composition/index.js'
import { quantity } from '../../../../packages/engine/src/units/index.js'
import { rot } from '../kit'
import type { Demo, Vec3 } from '../spec'
import { Setpiece, clamp, smooth } from './land'

/** Sample one canonical two-link leg, then place its bend plane in the walking direction. */
const leg = compileRig(
  constrain(
    rig(
      skeleton(
        space('stair', 'm'),
        joint('Hip', null),
        joint('Knee', 'Hip', offset('m', 0.5, 0, 0)),
        joint('Ankle', 'Knee', offset('m', 0.5, 0, 0)),
        joint('Foot', null, slide('x', drive('length', 'm'))),
      ),
      clip(
        channel(
          'length',
          track('m', keyframe(seconds(0), quantity('m', 0)), keyframe(seconds(1), quantity('m', 1))),
        ),
      ),
    ),
    reach(twoBone('Hip', 'Knee', 'Ankle', 'y'), 'Foot', 'clamp'),
  ),
)
function bend(a: Vec3, b: Vec3, s: number): Vec3 {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    d = Math.hypot(dx, dy)
  const pose = leg.read(clamp(d / s))
  if (!pose.ok) throw Error(pose.error.code)
  const [x, y] = pose.value.joints.Knee.position
  return [a[0] + (s * (x * dx - y * dy)) / d, a[1] + (s * (x * dy + y * dx)) / d, a[2]]
}

const period = 0.46,
  stepWidth = 0.39,
  rise = 0.152
const height = (index: number) => clamp(index - 1, 0, 10) * rise
const walkX = (index: number) => -3.2 + index * stepWidth
export function walk(t: number, corrected: boolean, s: number) {
  const elapsed = Math.max(0, t / period)
  const phase = Math.min(elapsed, 14),
    shift = smooth((elapsed - 14) / 4) * 1.55
  const left = Math.floor(phase),
    k = phase - left
  const x = walkX(phase - 0.5) + shift,
    level = height(phase - 0.5)
  const hip = level + s * (0.843 + 0.026 * Math.cos(Math.PI * k * 2))
  const feet = [-1, 1].map((side, i) => {
    const plant = (left + i) % 2 === 0
    const dest = plant ? left : left + 1
    const from = plant ? left : left - 1
    const lift = plant ? 0 : Math.sin(k * Math.PI)
    const step = from + (dest - from) * smooth(k)
    const px = walkX(step) + shift
    const actual = height(from) + (height(dest) - height(from)) * smooth(k) + lift * 0.26
    const base = level + 0.085 * lift
    return {
      side,
      plant,
      x: corrected ? px : px + 0.098 * Math.sin(phase * Math.PI),
      y: corrected ? actual : base,
      drift: plant && !corrected ? Math.abs(0.098 * Math.sin(phase * Math.PI)) : 0,
      level: actual,
    }
  })
  return { x, hip, feet, shift, landings: left, aboard: phase === 14, look: smooth((elapsed - 16) / 2) }
}
function porter(l: Setpiece, t: number, z: number, corrected: boolean, s: number) {
  const body = walk(t, corrected, s)
  const { x, hip, look } = body
  const color = corrected ? 'mint' : 'red'
  const at = (a: number, b: number, c: number): Vec3 => [x + s * a, hip + s * b, z + s * c]
  l.put('box', 'navy', at(0, 0.02, 0), [0.3 * s, 0.206 * s, 0.388 * s])
  l.put('box', color, at(0.045, 0.292, 0), [0.315 * s, 0.472 * s, 0.478 * s], rot(0, 0, -0.11))
  l.put('box', 'cream', at(0.045, 0.32, 0), [0.332 * s, 0.068 * s, 0.492 * s])
  l.put('box', 'bark', at(-0.148, 0.297, 0), [0.141 * s, 0.48 * s, 0.39 * s])
  l.put('sphere', 'skin', at(0.08, 0.711, 0), [0.4 * s, 0.421 * s, 0.374 * s])
  l.put('sphere', color, at(0.069, 0.842, 0), [0.45 * s, 0.24 * s, 0.443 * s])
  const turn = look * (z > 0 ? -0.91 : 0.91)
  l.put(
    'box',
    'glass',
    at(0.08 + 0.15 * Math.cos(turn), 0.707, -0.15 * Math.sin(turn)),
    [0.152 * s, 0.133 * s, 0.37 * s],
    rot(turn),
  )
  l.put('cylinder', color, at(0.075 + 0.03 * Math.cos(turn), 0.809, -0.03 * Math.sin(turn)), [
    0.48 * s,
    0.043 * s,
    0.47 * s,
  ])
  const box = at(0.484, 0.242, 0)
  l.crate(...box, 0.5 * s)
  for (const foot of body.feet) {
    const lateral = 0.12 * foot.side
    const a = at(0, 0, lateral)
    const b: Vec3 = [foot.x, foot.y + 0.08 * s, a[2]]
    const knee = bend(a, b, s)
    l.line('navy', a, knee, 0.177 * s)
    l.line('steel', knee, b, 0.14 * s)
    l.put('sphere', color, knee, 0.179 * s)
    l.box('glass', foot.x + 0.025 * s, foot.y + 0.071 * s, b[2], 0.246 * s, 0.133 * s, 0.154 * s)
    l.box(
      foot.plant ? (corrected ? 'go' : 'stop') : 'cream',
      foot.x + 0.025 * s,
      foot.y + 0.01,
      b[2],
      0.26 * s,
      0.021,
      0.16 * s,
    )
    const elbow = at(0.104, 0.138, 0.325 * foot.side)
    const wrist = at(0.484, 0.146, 0.287 * foot.side)
    l.line(color, at(0.052, 0.444, 0.29 * foot.side), elbow, 0.145 * s)
    l.line('navy', elbow, wrist, 0.124 * s)
    l.put('box', 'cream', wrist, [0.12 * s, 0.11 * s, 0.074 * s])
  }
  return body
}
export const cargo: Demo = {
  id: 11,
  title: '계단을 오르는 운반인',
  subtitle: '뒤쪽 주황색 보행과 앞쪽 청록색 접지 보정의 차이를 확인하세요.',
  actions: ['다시 운반', '발 확대', '체격 전환', '관중 전환', '감속'],
  hint: '청록색 신발 밑창은 발이 고정된 구간입니다. 발판이 출발한 뒤에는 발판 좌표를 따릅니다.',
  create() {
    let t = 0,
      close = false,
      s = 1,
      crowd = false,
      slow = false
    return ({ action, dt }) => {
      if (action === '다시 운반') t = 0
      if (action === '발 확대') close = !close
      if (action === '체격 전환') s = s === 1 ? 1.24 : 1
      if (action === '관중 전환') crowd = !crowd
      if (action === '감속') slow = !slow
      t = (t + dt * (slow ? 0.32 : 1)) % 10.2
      const l = new Setpiece()
      l.ridge(17)
      l.box('granite', 0, -0.88, 0, 24, 0.8, 26)
      l.box('sand', -5.24, -0.3, 0, 5.22, 0.6, 4.16)
      l.box('granite', 5.68, 0.46, 0, 2.69, 2.12, 4.17)
      for (let i = 2; i <= 11; i++) {
        const y = height(i)
        l.box(i % 2 ? 'chalk' : 'stone', walkX(i), y / 2 - 0.29, 0, stepWidth, y + 0.58, 4.15)
        l.box('brass', walkX(i) - stepWidth * 0.42, y + 0.012, 0, 0.054, 0.024, 4.17)
      }
      for (const z of [-1.93, 1.93]) {
        if (z > 0) continue
        for (let i = 0; i < 6; i++)
          l.box('steel', walkX(2 * i + 1), height(2 * i + 1) + 0.35, z, 0.06, 0.75, 0.06)
        l.line('rust', [walkX(1), 0.7, z], [walkX(11), height(11) + 0.7, z], 0.067)
      }
      const plain = porter(l, t, -0.93, false, s),
        fixed = porter(l, t, 0.93, true, s)
      l.box('teal', 1.996 + fixed.shift, 1.386, 0, 1.39, 0.267, 4.1)
      for (let i = -2; i <= 2; i++)
        l.box('gold', 1.996 + fixed.shift + i * 0.275, 1.39, 2.06, 0.12, 0.21, 0.02, rot(0, 0, 0.41))
      for (const side of [-1, 1]) {
        l.box('steel', 2.78, 0.67, side * 1.78, 3.26, 0.24, 0.126)
        for (const x of [1.68, 2.31]) {
          l.put(
            'cylinder',
            'brass',
            [x + fixed.shift, 1.017, side * 1.78],
            [0.45, 0.16, 0.45],
            rot(0, Math.PI / 2),
          )
          l.put(
            'cylinder',
            'navy',
            [x + fixed.shift, 1.017, side * 1.78],
            [0.18, 0.17, 0.18],
            rot(0, Math.PI / 2),
          )
        }
      }
      l.crate(5.39, 1.91, -0.68, 0.78)
      l.crate(-4.74, 0.37, -0.34, 0.74)
      l.worker(4.78, 1.52, 0, 'gold', 0, Math.PI)
      if (crowd)
        for (let i = 0; i < 12; i++)
          l.worker(i * 0.71 - 4.26, -0.45, -2.91, i % 2 ? 'rust' : 'teal', 0, -1.57)
      const drift = (b: typeof plain) => Math.max(...b.feet.map((f) => f.drift))
      return l.scene(
        close ? [fixed.x + 0.7, fixed.hip + 0.33, 3.44] : [-1.52, 4.15, 9.4],
        close ? [fixed.x, fixed.hip - 0.48, 0.9] : [0.46, 1.42, 0],
        {
          '접지 횟수': fixed.landings,
          '보정 전 편차': (drift(plain) * 100).toFixed(1) + ' cm',
          '보정 후 편차': (drift(fixed) * 100).toFixed(1) + ' cm',
          체격: s.toFixed(2) + '배',
        },
        fixed.aboard
          ? '발판이 운반인을 옮깁니다. 도착하면 동료에게 고개를 돌립니다.'
          : '같은 보폭을 쓰고 주황색은 평면 기준, 청록색은 계단 표면에 발을 고정합니다.',
        close ? 0.69 : 0.78,
      )
    }
  },
}
