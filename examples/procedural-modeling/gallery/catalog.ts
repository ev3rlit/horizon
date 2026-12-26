import { z } from 'zod'
import { scale } from '../../../packages/reference/src/math.js'
import { cactus } from './cactus.js'
import { camera } from './camera.js'
import { kettle } from './kettle.js'
import { lamp } from './lamp.js'
import { lighthouse } from './lighthouse.js'
import { seaplane } from './seaplane.js'
import type { Piece, V } from './kit.js'
import { project } from './project.js'

// The lens assembly and task lamp are laid out in local design units.
// Convert translations and local scales together to preserve joint locations.
function metres(pieces: Piece[], unit: number) {
  return pieces.map((p) => ({
    ...p,
    position: scale(p.position, unit),
    scale: scale(p.scale ?? [1, 1, 1], unit),
  }))
}

export const names = ['lighthouse', 'seaplane', 'camera', 'lamp', 'kettle', 'cactus'] as const
export type Name = (typeof names)[number]
type Study = {
  title: string
  field: string
  label: string
  unit: string
  initial: number
  edited: number
  direction: V
  make: (value: number) => Piece[]
}
export const catalog: Record<Name, Study> = {
  lighthouse: {
    title: '해안 등대',
    field: 'balconyHeight',
    label: '전망대 높이',
    unit: 'm',
    initial: 6,
    edited: 8,
    direction: [0.5, 0.26, 1],
    make: lighthouse,
  },
  seaplane: {
    title: '수상비행기',
    field: 'span',
    label: '날개 폭',
    unit: 'm',
    initial: 10,
    edited: 12,
    direction: [1.15, 0.27, 0.9],
    make: seaplane,
  },
  camera: {
    title: '이안 반사식 카메라',
    field: 'extension',
    label: '렌즈 전진 거리',
    unit: 'mm',
    initial: 2.6,
    edited: 13,
    direction: [0.64, 0.38, 1],
    make: (mm) => metres(camera(mm / 65), 0.065),
  },
  lamp: {
    title: '관절식 스탠드',
    field: 'angle',
    label: '아래 팔의 기울기',
    unit: 'rad',
    initial: 0.62,
    edited: 0.28,
    direction: [0.44, 0.37, 1],
    make: (rad) => metres(lamp(rad), 0.24),
  },
  kettle: {
    title: '법랑 주전자',
    field: 'width',
    label: '몸통 지름',
    unit: 'm',
    initial: 0.22,
    edited: 0.28,
    direction: [0.35, 0.38, 1],
    make: kettle,
  },
  cactus: {
    title: '꽃 핀 선인장',
    field: 'branches',
    label: '가지 수',
    unit: '개',
    initial: 2,
    edited: 4,
    direction: [0.45, 0.34, 1],
    make: cactus,
  },
}

const recipe = z.strictObject({
  version: z.literal(1),
  model: z.enum(names),
  field: z.string(),
  unit: z.string(),
  value: z.number(),
})
export function recipeFor(model: Name, value = catalog[model].initial) {
  const { field, unit } = catalog[model]
  return recipe.parse({ version: 1, model, field, unit, value })
}

export function fromRecipe(raw: unknown) {
  const input = recipe.parse(raw)
  const spec = catalog[input.model]
  if (input.field !== spec.field || input.unit !== spec.unit)
    throw Error('Expected ' + spec.field + ' in ' + spec.unit)
  return project(input.model, spec.make(input.value))
}
