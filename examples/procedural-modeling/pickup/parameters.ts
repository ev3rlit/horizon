import { z } from 'zod'
import {
  collection,
  compile,
  execute,
  fields,
  inputs,
  list,
  math,
} from '../../../packages/engine/src/operation'
import { EngineFault, type Result } from '../../../packages/engine/src/result'

const dimension = (
  group: string,
  label: string,
  description: string,
  min: number,
  initial: number,
  max: number,
  step = 5,
  unit = 'mm',
) => ({ group, label, description, min, initial, max, step, unit })

export const controls = {
  bedLength: dimension(
    '적재함',
    '적재함 길이',
    '뒤 차축과 휠하우스, 테일게이트가 함께 이동합니다.',
    1450,
    1580,
    2130,
    10,
  ),
  bedDepth: dimension('적재함', '적재함 깊이', '상단 레일을 유지하고 바닥을 내립니다.', 435, 510, 595),
  cabLength: dimension(
    '캐빈',
    '캐빈 길이',
    '앞유리 하단부터 캐빈 뒷벽까지의 거리입니다.',
    2010,
    2210,
    2480,
    10,
  ),
  roofRise: dimension(
    '캐빈',
    '지붕 높이',
    '창문 하단 기준선부터 루프 중앙까지 올립니다.',
    515,
    585,
    675,
  ),
  rake: dimension('캐빈', '앞유리 경사', '수직선에서 뒤로 기울이는 각도입니다.', 30, 42, 50, 1, '°'),
  bodyWidth: dimension(
    '차체',
    '차폭',
    '펜더를 제외한 차체 폭에 맞춰 윤거도 조정합니다.',
    1780,
    1880,
    2020,
    10,
  ),
  bodyHeight: dimension(
    '차체',
    '차고',
    '사이드실에서 창문 하단 기준선까지의 높이입니다.',
    790,
    850,
    930,
  ),
  clearance: dimension(
    '차체',
    '지상고',
    '차대 하단을 올립니다. 타이어는 지면에 남습니다.',
    195,
    245,
    340,
  ),
  hoodLength: dimension(
    '전면',
    '보닛 길이',
    '앞 차축을 기준으로 캐빈과 뒤쪽 모듈을 옮깁니다.',
    1110,
    1240,
    1460,
    10,
  ),
  hoodHeight: dimension(
    '전면',
    '보닛 높이',
    '사이드실 기준 앞쪽 노즈 상단의 높이입니다.',
    685,
    750,
    805,
  ),
  flare: dimension('펜더', '펜더 돌출량', '휠아치 둘레의 바깥 굴곡을 넓힙니다.', 30, 65, 115),
  archGap: dimension('펜더', '휠아치 여유', '타이어 정점에서 아치 안쪽까지의 여유입니다.', 55, 105, 155),
  tire: dimension('바퀴', '타이어 직경', '차축과 휠하우스를 함께 조절합니다.', 740, 810, 880, 10),
  tread: dimension('바퀴', '타이어 폭', '폭에 따라 바깥 어깨와 림 폭이 바뀝니다.', 235, 275, 315),
  rim: dimension('바퀴', '림 직경', '림과 타이어 사이에 최소 110 mm를 남깁니다.', 17, 19, 22, 1, 'in'),
  shoulder: dimension(
    '디자인',
    '숄더 라인 높이',
    '창문 아래 프레스 선과 적재함 레일을 이동합니다.',
    -30,
    0,
    40,
  ),
  crown: dimension('디자인', '곡면 볼륨', '도어, 보닛과 지붕의 볼록한 정도입니다.', 12, 32, 60, 2),
} as const

export type Key = keyof typeof controls
export type Values = Readonly<Record<Key, number>>
export const keys = Object.keys(controls) as Key[]
export const defaults: Values = Object.freeze(
  Object.fromEntries(keys.map((k) => [k, controls[k].initial])) as Values,
)
export const presets = [
  { name: '더블캡', values: defaults },
  {
    name: '롱베드',
    values: {
      ...defaults,
      cabLength: 2040,
      bedLength: 2080,
      bedDepth: 570,
      rim: 17,
      bodyWidth: 1820,
      tire: 760,
      clearance: 205,
      hoodLength: 1170,
      rake: 35,
    },
  },
  {
    name: '오프로드',
    values: {
      ...defaults,
      cabLength: 2270,
      bedLength: 1470,
      bodyWidth: 1990,
      clearance: 315,
      flare: 110,
      tire: 870,
      tread: 315,
      archGap: 150,
      rim: 18,
      roofRise: 610,
      crown: 48,
      hoodHeight: 795,
    },
  },
] as const

// Reciprocal bounds ensure that either control can be dragged to its displayed endpoint.
export function bounds(k: Key, p: Values) {
  const { min, max, step } = controls[k]
  if (k === 'rim') return { min, max: Math.min(max, Math.floor((p.tire - 220) / 25.4)) }
  if (k === 'tire') return { min: Math.max(min, Math.ceil((p.rim * 25.4 + 220) / step) * step), max }
  if (k === 'hoodHeight') return { min, max: Math.min(max, p.bodyHeight - 45) }
  if (k === 'bodyHeight') return { min: Math.max(min, p.hoodHeight + 45), max }
  return { min, max }
}
export function edit(p: Values, k: Key, n: number): Values {
  if (!Number.isFinite(n)) throw Error('유효한 숫자를 입력하세요.')
  const { min, max } = bounds(k, p),
    { step } = controls[k]
  const value = Math.max(min, Math.min(max, Math.round((n - min) / step) * step + min))
  return value === p[k] ? p : Object.freeze({ ...p, [k]: value })
}
const schema = Object.fromEntries(
  keys.map((k) => [k, z.number().int().min(controls[k].min).max(controls[k].max)]),
) as Record<Key, z.ZodNumber>
export const parameters = z.strictObject(schema).superRefine((p, ctx) => {
  for (const k of keys) {
    const { min, max } = bounds(k, p)
    if (p[k] < min || p[k] > max || (p[k] - min) % controls[k].step !== 0)
      ctx.addIssue({
        code: 'custom',
        path: [k],
        message: controls[k].label + ' 범위와 간격을 확인하세요.',
      })
  }
})

export function read<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

// All design stations are in millimetres. X is transverse, Y points up, +Z runs aft.
// The front axle stays fixed even when the overhang or the load box is edited.
export const nose = -2490,
  front = -1650
// The low front guard and the parking sensor caps are the actual end stops.
export const guardFace = nose - 117,
  rearCap = 115,
  gateDepth = 98,
  rearSetback = 870,
  frontWallDepth = 34
const { add, subtract, divide, multiply } = math
const t = inputs(schema)
const cowl = add(nose, t.hoodLength)
const cabEnd = add(cowl, t.cabLength)
const start = add(cabEnd, 80)
const end = add(start, t.bedLength)
const rear = subtract(end, rearSetback)
const sill = add(t.clearance, 210)
const belt = add(sill, t.bodyHeight)
const rail = add(add(belt, t.shoulder), 69)
const half = divide(t.bodyWidth, 2)
const radius = divide(t.tire, 2)
const track = add(subtract(half, divide(t.tread, 2)), multiply(t.flare, 0.48))
const plan = read(
  compile(
    fields({
      cowl,
      cabEnd,
      start,
      end,
      rear,
      sill,
      belt,
      rail,
      half,
      radius,
      track,
      floor: subtract(rail, t.bedDepth),
      roof: add(belt, t.roofRise),
      hood: add(sill, t.hoodHeight),
      opening: add(radius, t.archGap),
      rimRadius: multiply(t.rim, 12.7),
      tail: add(end, gateDepth),
      wheelbase: subtract(rear, front),
      length: subtract(add(end, gateDepth + rearCap), guardFace),
      axles: collection.map(list(front, rear), (station) => fields({ station, track, radius })),
    }),
    { inputs: schema },
  ),
)
export function layout(p: Values) {
  const dimensions = read(execute(plan, { inputs: p }))
  return { ...p, ...dimensions }
}
export type Layout = ReturnType<typeof layout>
