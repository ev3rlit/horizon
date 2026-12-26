import type { Species } from './species'

// Fourteen joints keep the world axes at rest, so a pose is one small
// rotation per joint. No clip, no hidden state: the same inputs always give
// the same pose, which is what replays and still screenshots rely on.
export const joints = [
  'body', 'neck', 'head', 'earL', 'earR', 'tail',
  'legFL', 'shinFL', 'legFR', 'shinFR', 'legBL', 'shinBL', 'legBR', 'shinBR',
] as const
export type Joint = (typeof joints)[number]
export const parents: Partial<Record<Joint, Joint>> = {
  neck: 'body', head: 'neck', earL: 'head', earR: 'head', tail: 'body',
  legFL: 'body', legFR: 'body', legBL: 'body', legBR: 'body',
  shinFL: 'legFL', shinFR: 'legFR', shinBL: 'legBL', shinBR: 'legBR',
}
export type Moment = {
  time: number
  /** Distance walked, in simulation steps. */
  steps: number
  moving: number
  stamp?: number
  wave: number
  charge: number
  release: number
  hurt: number
  /** 1 grazes in peace, 0 watches the opposite herd. */
  peace: number
  down: number
}
export type Pose = Record<Joint, [number, number, number]> & { lift: number; back: number; roll: number }
const tau = Math.PI * 2
const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}
/** A rare, slow event: 0 most of the time, one soft bump per period. */
const now_and_then = (t: number, period: number, length: number) => {
  const x = ((t % period) + period) % period
  return x < length ? Math.sin((x / length) * Math.PI) ** 2 : 0
}

export function pose(kind: Species, m: Moment): Pose {
  const { gait, graze } = kind
  const t = m.time + m.wave * 7
  const breath = Math.sin(t * 1.7)
  const walk = m.steps * (gait === 'hop' ? 0.13 : gait === 'waddle' ? 0.13 : 0.15)
  const go = m.moving * (1 - m.down)
  const swing = gait === 'hop' ? 0.62 : gait === 'waddle' ? 0.34 : 0.46
  const p = Object.fromEntries(joints.map((j) => [j, [0, 0, 0]])) as unknown as Pose
  p.lift = 0
  p.back = 0
  p.roll = 0
  if (gait === 'hop') {
    // Both hind legs push together; the front pair lands first.
    const hop = Math.max(0, Math.sin(walk)) * go
    const lean = Math.cos(walk) * go
    p.lift = hop * 0.26
    p.body[0] = -lean * 0.16
    for (const s of ['L', 'R'] as const) {
      p[`legB${s}`][0] = -lean * swing
      p[`shinB${s}`][0] = Math.max(0, lean) * 0.5
      p[`legF${s}`][0] = lean * swing * 0.8 - hop * 0.3
    }
    p.earL[0] = p.earR[0] = -hop * 0.55
  } else {
    // Diagonal pairs: front-left moves with back-right.
    for (const [leg, phase] of [['FL', 0], ['BR', 0.4], ['FR', Math.PI], ['BL', Math.PI + 0.4]] as const) {
      const a = Math.sin(walk + phase)
      p[`leg${leg}`][0] = a * swing * go
      p[`shin${leg}`][0] = Math.max(0, Math.cos(walk + phase)) * swing * 0.95 * go
    }
    p.lift = Math.abs(Math.sin(walk)) * 0.035 * go
    p.roll = Math.sin(walk) * (gait === 'waddle' ? 0.05 : 0.018) * go
    p.neck[0] = Math.sin(walk * 2) * 0.035 * go
  }
  if (m.stamp) {
    // One forefoot lifts between two alarm beats, then drops as weight
    // shifts onto it. The cue timing comes from combat and survives replay.
    const raise = m.stamp * (1 - m.down)
    p.legFL[0] -= raise * 0.86
    p.shinFL[0] += raise * 1.32
    p.roll -= raise * 0.07
    p.body[0] -= raise * 0.15
    p.neck[0] += raise * 0.22
  }
  // Grazing: heads go down one after another, stay a while, and come back up.
  const cycle = 0.5 + 0.5 * Math.sin(t * 0.34 + Math.sin(t * 0.13))
  const eat = smooth((cycle - 0.34) * 2.4) * m.peace * (1 - go)
  p.neck[0] += eat * graze
  p.head[0] += -eat * graze * 0.24 + eat * Math.sin(t * 6) * 0.035
  // Looking around, ears first.
  const look = Math.sin(t * 0.41) * now_and_then(t, 9, 5)
  p.neck[1] += look * 0.28 * m.peace
  p.head[1] += look * 0.42 * m.peace
  p.earL[1] += now_and_then(t + 1, 5.3, 0.4) * 0.6 + look * 0.4
  p.earR[1] -= now_and_then(t + 3, 6.1, 0.4) * 0.6 - look * 0.4
  p.body[0] += breath * 0.006
  p.neck[0] += breath * 0.018
  p.tail[1] += Math.sin(t * 3.1) * 0.24 * (0.25 + now_and_then(t, 7, 2.4))
  // Charging: weight goes back, the head settles on the target. The face
  // does not change. Release is a single recoil of the whole body.
  const brace = smooth(m.charge)
  p.back -= brace * 0.07
  p.neck[0] -= brace * 0.2
  p.head[0] += brace * 0.17
  p.earL[0] -= brace * 0.5
  p.earR[0] -= brace * 0.5
  p.lift += brace * Math.sin(t * 41) * 0.007
  const kick = m.release * m.release
  p.back -= kick * 0.17
  p.body[0] -= kick * 0.09
  p.neck[0] += kick * 0.27
  p.head[0] -= kick * 0.23
  p.body[0] -= m.hurt * 0.1
  p.back -= m.hurt * 0.1
  p.head[2] += m.hurt * Math.sin(t * 24) * 0.14
  // Defeat is lying down for a nap, not dying.
  if (m.down > 0) {
    const d = smooth(m.down)
    for (const s of ['FL', 'FR', 'BL', 'BR'] as const) {
      p[`leg${s}`][0] += (s[0] === 'F' ? -1.35 : 1.3) * d
      p[`shin${s}`][0] += (s[0] === 'F' ? 2.3 : -1.9) * d
    }
    p.neck[0] += 0.55 * d * graze
    p.head[0] -= 0.3 * d
    p.earL[2] += 0.4 * d
    p.earR[2] -= 0.4 * d
  }
  return p
}
export const gaitPeriod = (kind: Species) => tau / (kind.gait === 'walk' ? 0.15 : 0.13)
