import { obj, rot, mat, rng } from '../kit'
import { shore } from './coast'
import type { Demo, Instance } from '../spec'
import { inspect } from './inspector'
type Edit = { material: 'stone'; where: ('rain' | 'open')[]; factor: number; slip?: number }
const wet = (column: number, row: number) => column >= 2 && column <= 8 && row < 7
const roof = (column: number) => column < 5
export function compileEdit(edit: Edit) {
  const saved = JSON.stringify(edit)
  const plan = JSON.parse(saved) as Edit
  return (sample: { column: number; row: number; albedo: number; friction: number }) => {
    const applies = plan.where.every((test) =>
      test === 'rain' ? wet(sample.column, sample.row) : !roof(sample.column),
    )
    return applies
      ? { ...sample, albedo: sample.albedo * plan.factor, friction: plan.slip ?? sample.friction }
      : sample
  }
}
const ai: Edit = { material: 'stone', where: ['rain', 'open'], factor: 0.46 }
const surfaces = [
  ...shore,
  mat('dryStone', '#c5b79d', 0.82),
  mat('damp', '#c5b79d', 0.26),
  ...(['dryStone', 'damp'] as const).map((v, i) => {
    const row = mat(v + 'Dark', '#c5b79d', i ? 0.26 : 0.82)
    const [r, g, b] = row.baseColor!
    return { ...row, baseColor: [r * 0.46, g * 0.46, b * 0.46, 1] as const }
  }),
]
export const wetEdit: Demo = {
  id: 18,
  title: '빗속의 돌만 더 어둡게',
  subtitle: '비가 닿은 바닥만 어둡게 하세요. 처마 밑과 마찰은 그대로 남겨야 합니다.',
  actions: [
    '강우 조건',
    '지붕 제외',
    '편집 적용',
    'AI 편집 재생',
    '전체 변경',
    '마찰 오류',
    '위에서 보기',
  ],
  hint: '두 조건을 선택한 뒤 적용하세요. AI 버튼은 사전에 작성한 편집안을 재생합니다.',
  create() {
    let rain = false,
      uncovered = false,
      above = false,
      author = '원본',
      current: Edit = { ...ai, where: [], factor: 1 }
    let first: number | undefined
    const canopy: Instance[] = []
    for (const x of [-5, -0.44])
      for (const z of [-3.82, 3.82]) {
        canopy.push(
          obj('post' + x + 'z' + z, 'cylinder', 'tile', [x, 1.74, z], [0.23, 3.48, 0.23]),
          obj('collar' + x + 'z' + z, 'cylinder', 'gilt', [x, 0.33, z], [0.35, 0.67, 0.35]),
        )
      }
    for (let i = 0; i < 14; i++)
      canopy.push(obj('timber' + i, 'box', 'beam', [-2.78, 3.37, -4.08 + i * 0.63], [5.62, 0.24, 0.21]))
    canopy.push(obj('tileRoof', 'box', 'copper', [-2.78, 3.56, 0], [5.62, 0.18, 8.89]))
    const roll = rng(1745)
    const drops = Array.from({ length: 99 }, () => [roll() * 4.24, roll() * 6, roll() * 7.11 - 4])
    return ({ time, action }) => {
      if (action === '강우 조건') rain = !rain
      if (action === '지붕 제외') uncovered = !uncovered
      if (action === '위에서 보기') above = !above
      if (action === '편집 적용') {
        author = '직접 편집'
        current = {
          ...ai,
          where: [...(rain ? ['rain' as const] : []), ...(uncovered ? ['open' as const] : [])],
        }
      }
      if (action === 'AI 편집 재생') {
        author = 'AI 기록'
        current = ai
      }
      if (action === '전체 변경') {
        author = '오류 입력'
        current = { ...ai, where: [] }
      }
      if (action === '마찰 오류') {
        author = '오류 입력'
        current = { ...ai, slip: 0.15 }
      }
      const run = compileEdit(current)
      const check = inspect(run)
      if (check.error === 0) first ??= time
      const instances = above ? [] : canopy.slice()
      instances.push(obj('ground', 'box', 'basalt5', [0, -0.33, 0], [96, 0.28, 96]))
      for (let row = 0; row < 8; row++)
        for (let column = 0; column < 10; column++) {
          const damp = wet(column, row) && !roof(column)
          const p = run({ column, row, friction: damp ? 0.47 : 0.84, albedo: 1 })
          instances.push(
            obj(
              'stone' + column + 'x' + row,
              'box',
              (damp ? 'damp' : 'dryStone') + (p.albedo < 1 ? 'Dark' : ''),
              [1.1 * column - 4.95, 0.05, row * 1.1 - 3.85],
              [1.06, 0.39, 1.06],
            ),
          )
        }
      if (!above)
        for (const [i, [x, y, z]] of drops.entries())
          instances.push(
            obj(
              'droplet' + i,
              'box',
              'foam',
              [x, 0.23 + ((y + 6 - ((time * 3) % 6)) % 6), z],
              [0.014, 0.22, 0.014],
              rot(0, 0.14),
            ),
          )
      for (let i = 0; i < 21; i++) {
        const x = (i - 10) * 0.71
        instances.push(
          obj(
            'bank' + i,
            'rock',
            'basalt' + (i % 5),
            [x, 0.03, -5.47],
            [1.4, 0.98 + 0.7 * Math.cos(i * 3), 1.57],
            rot(i),
          ),
        )
        for (let k = 0; k < 4; k++)
          instances.push(
            obj(
              'leaf' + i + 'k' + k,
              'cone',
              'moss',
              [x + 0.17 * k, 0.61, -5.25],
              [0.24, 1.53, 0.31],
              rot(i, 0.36 * k, 0.2 * k),
            ),
          )
      }
      const filter =
        [rain ? '비가 온 곳' : '', uncovered ? '지붕 제외' : ''].filter(Boolean).join(' + ') || '전체'
      return {
        eye: above ? [0, 13, 0.45] : [4.2, 6.2, 12.3],
        target: [0, 0.1, 0],
        cut: action === '위에서 보기',
        instances,
        surfaces,
        metrics: {
          작업: author,
          선택: filter,
          '색 변경': check.changed + ' / 80',
          오류: check.error,
          '최초 통과': first === undefined ? '—' : first.toFixed(1) + ' s',
        },
        note:
          author === '원본'
            ? '왼쪽 처마 아래와 맨 오른쪽 건조한 열은 유지하세요.'
            : check.error
              ? '색상 또는 마찰이 잘못된 지점이 있습니다.'
              : '검사 통과 · 젖은 돌 28개만 변경했습니다.',
      }
    }
  },
}
