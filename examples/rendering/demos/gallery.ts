import type { Demo } from './spec'
import { studio } from './studio'
import { sky, samples, wheel } from './light'
import { room } from './room'
import { coast } from './coast'
import { life } from './life'
import { expedition } from './expedition'
import { scanChoices, scanModes } from '../spatial-scan/choices'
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
export const wilderness = {
  id: 21,
  title: 'VAST WILDERNESS',
  actions: ['초원', '풀잎', '숲길', '구릉', '상공', '고속 횡단', '야생초', '숲 가장자리'],
}
export const basalt = {
  id: 22,
  title: 'BASALT REACH',
  actions: ['능선길', '억새 이삭', '해안 전경', '고개 너머'],
}
export const copperbend = {
  id: 23,
  title: 'COPPERBEND',
  actions: [
    '굽이치는 강',
    '물가',
    '침엽수 능선',
    '계곡 상공',
    '들꽃 비탈',
    '물가 산책길',
    '강둑 숲길',
    '강변 초원 하강',
    '유역 실험',
  ],
}
const spatialScans = scanChoices.map((shot) => ({
  ...shot,
  actions: [...scanModes.map((mode) => mode.label), shot.edit],
}))
export const catalogue = [...demos, passage, wilderness, basalt, copperbend, ...spatialScans].sort(
  (a, b) => a.id - b.id,
)
export const code = (n: number) => 'D' + String(n).padStart(2, '0')
