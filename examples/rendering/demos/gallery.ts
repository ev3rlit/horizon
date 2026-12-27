import type { Demo } from './spec'
import { studio } from './studio'
import { sky, samples, wheel } from './light'
import { room } from './room'
import { coast } from './coast'
import { life } from './life'
import { expedition } from './expedition'
export const demos: Demo[] = [...studio, sky, samples, room, wheel, coast, ...life, ...expedition].sort(
  (a, b) => a.id - b.id,
)
export const passage = {
  id: 13,
  title: '잠시, 이곳에',
  subtitle: '검은 모래 위를 걷고 부양 바이크에 올라 강을 건너세요.',
  actions: ['바로 걷기', '인트로', '바이크 근접'],
  hint: 'WASD 이동 · E 승하차 · Shift 가속 · V 시점',
}
export const catalogue = [...demos, passage].sort((a, b) => a.id - b.id)
export const code = (n: number) => 'D' + String(n).padStart(2, '0')
