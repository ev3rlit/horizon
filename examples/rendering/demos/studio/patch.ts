import { obj, rot } from '../kit'
import { shore } from './coast'
import type { Demo, Instance } from '../spec'

type Stone = { shape: number; color: string }
const original: Stone = { shape: 1, color: 'basalt1' }
const shape = { shape: 1.82 },
  finish = { color: 'copper' }
export function merge(base: Stone, a: Partial<Stone>, b: Partial<Stone>) {
  for (const key of Object.keys(a) as (keyof Stone)[])
    if (key in b && a[key] !== b[key]) throw Error('돌 원본의 ' + key + ' 필드가 충돌했습니다.')
  return { ...base, ...a, ...b }
}
const pages = (s: Stone) => [JSON.stringify([s.shape, 1 / s.shape]), JSON.stringify([s.color, 0.38])]
const saved = JSON.stringify({ id: 'jade', slot: 4 })
export function deployment() {
  let live = pages(original),
    draft: string[] | undefined
  let path = 'quarry/jade',
    bytes = 0,
    stamp = 1,
    result = '원본 돌과 두 작업자의 변경을 비교하세요.'
  let missing = false,
    conflict = false
  let ms = 0
  return (action?: string) => {
    if (action === '위치 이동') path = path === 'quarry/jade' ? 'vault/jade' : 'quarry/jade'
    if (action === '충돌 주입') conflict = !conflict
    if (action === '파일 누락') missing = !missing
    if (action === '원본 복원') {
      live = pages(original)
      stamp = 1
      draft = undefined
      bytes = 0
      result = '작업 전 돌을 복원했습니다.'
    }
    if (action === '패치 중단' || action === '병합·설치' || action === '이어받기') {
      const start = performance.now()
      try {
        if (missing) throw Error('파일을 찾지 못했습니다. ' + path)
        const model = merge(original, shape, conflict ? { ...finish, shape: 0.72 } : finish)
        const clean = pages(model)
        if (action === '이어받기' && !draft) throw Error('중단된 설치가 없습니다.')
        if (action !== '이어받기') {
          draft = live.slice()
          bytes = 0
        }
        for (let i = 0; i < clean.length; i++) {
          if (draft![i] !== clean[i]) {
            draft![i] = clean[i]
            bytes += new TextEncoder().encode(clean[i]).length
          }
          if (!i && action === '패치 중단') break
        }
        if (action === '패치 중단')
          result = '첫 페이지에서 중단했습니다. 하단 돌은 이전 판을 유지합니다.'
        else {
          if (JSON.stringify(clean) !== JSON.stringify(draft)) throw Error('증분 변환 불일치')
          live = draft!
          draft = undefined
          stamp = 2
          result =
            '두 페이지가 새 변환 결과와 일치합니다. 저장된 ' + JSON.parse(saved).id + '를 복원했습니다.'
        }
      } catch (e) {
        result = (e as Error).message
      }
      ms = performance.now() - start
    }
    return {
      model: { shape: JSON.parse(live[0])[0] as number, color: JSON.parse(live[1])[0] as string },
      path,
      stamp,
      draft: !!draft,
      missing,
      conflict,
      bytes,
      result,
      ms,
    }
  }
}
export const patch: Demo = {
  id: 17,
  title: '돌의 두 판본',
  subtitle: '뒤쪽의 형태와 표면을 병합합니다. 설치를 끊고 앞쪽 돌이 유지되는지 확인하세요.',
  actions: ['패치 중단', '이어받기', '충돌 주입', '파일 누락', '위치 이동', '병합·설치', '원본 복원'],
  create() {
    const step = deployment()
    return ({ action, time }) => {
      const s = step(action)
      const instances: Instance[] = [obj('floor', 'box', 'basalt5', [0, -0.7, 0], [180, 1, 180])]
      const stones = [{ ...original, ...shape }, s.model, { ...original, ...finish }]
      for (const [i, stone] of stones.entries()) {
        const x = (i - 1) * 4.5,
          z = i === 1 ? 3 : -2
        instances.push(
          obj('platform' + i, 'cylinder', 'indigo', [x, 0.08, z], [4.4, 0.55, 4.4]),
          obj(
            'cuff' + i,
            'cylinder',
            i === 1 && s.draft ? 'tile' : 'gilt',
            [x, 0.46, z],
            [4.1, 0.31, 4.1],
          ),
          obj('top' + i, 'cylinder', 'basalt0', [x, 0.71, z], [3.85, 0.21, 3.85]),
        )
        for (let j = -1; j <= 1; j++) {
          const h = (j === 0 ? 2.3 : 1.5) * stone.shape
          instances.push(
            obj(
              'jade' + i + 'n' + j,
              'rock',
              stone.color,
              [x + j * 0.82, 0.68 + h * 0.39, z + Math.sin(j) * 0.24],
              [1.38, h, 1.26],
              rot(0.3 * Math.sin(time * 0.4) + j, 0, j * -0.16),
            ),
          )
        }
        for (let j = 0; j < 30; j++)
          instances.push(
            obj(
              'tick' + i + 'n' + j,
              'box',
              j % 5 ? 'rope' : 'hot',
              [x + 1.73 * Math.cos(j * 0.20944), 0.827, z + 1.73 * Math.sin(j * 0.20944)],
              [0.03, 0.03, j % 5 ? 0.11 : 0.23],
              rot(-j * 0.20944 + 1.57),
            ),
          )
      }
      for (const n of [-1, 1])
        for (let j = 0; j < 7; j++)
          instances.push(
            obj(
              'path' + n + 'j' + j,
              'box',
              s.conflict || s.missing ? 'tile' : s.draft && j > 3 ? 'basalt3' : 'straw',
              [n * (3.12 - j * 0.29), -0.14, -0.39 + j * 0.32],
              [0.34, 0.16, 0.24],
              rot(0.7),
            ),
          )
      return {
        eye: [0, 8.4, 13],
        target: [0, 1.35, 0.1],
        instances,
        surfaces: shore,
        metrics: {
          설치판: 'v' + s.stamp,
          패치: s.bytes + ' B',
          변환: s.ms.toFixed(3) + ' ms',
          경로: s.path,
          오류:
            [s.conflict ? '충돌' : '', s.missing ? '누락' : ''].filter(Boolean).join(' · ') || '없음',
        },
        note: s.result,
      }
    }
  },
}
