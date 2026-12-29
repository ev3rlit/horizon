import type { MaterialGraphFile } from '@everlight/rendering/material'
import type { catalogEntries } from '../../../examples/rendering/materials/catalog'
import type { Editor } from './model/editor'

export type MaterialSummary = Pick<
  (typeof catalogEntries)[number],
  | 'id'
  | 'use'
  | 'label'
  | 'family'
  | 'route'
  | 'category'
  | 'condition'
  | 'response'
  | 'primary'
  | 'secondary'
  | 'join'
  | 'extentM'
  | 'compareId'
>
type LibrarySource = {
  entries: readonly MaterialSummary[]
  variants(key: string): readonly string[]
  open(key: string, variant?: string): MaterialGraphFile
}

// Search aliases are editor vocabulary. They never select a recipe or enter a graph.
const aliases: Record<string, string> = {
  F01: '아스팔트',
  F02: '파손 도로',
  F03: '트랙 타르 자갈',
  F04: '점토 벽돌',
  F05: '콘크리트 블록 포장',
  F06: '석재 블록',
  F07: '유약 타일',
  F08: '무유약 타일',
  F09: '테라코타',
  F10: '테라조 모자이크',
  F11: '타설 콘크리트',
  F12: '미장 콘크리트 스터코',
  F13: '숲 바닥',
  F14: '풀 초지 잔디',
  F15: '자갈 조약돌',
  F16: '달 표토',
  F17: '바위 지면',
  F18: '모래',
  F19: '눈',
  F20: '흙 진흙',
  F21: '금속 외장판 셔터',
  F22: '금속 발판 철망',
  F23: '판금 골강판 금속',
  F24: '분말 곡물',
  F25: '갈대 초가지붕',
  F26: '벽지',
  F27: '발포 소재',
  F28: '플라스틱',
  F29: '고무',
  F30: '비닐 리놀륨',
  F31: '돌 포장',
  F32: '암석 절벽',
  F33: '석판 석재 타일',
  F34: '석벽 잔해',
  F35: '카펫 매트',
  F36: '데님',
  F37: '니트',
  F38: '가죽',
  F39: '자카드 무늬',
  F40: '파일 벨벳',
  F41: '마대',
  F42: '기능성 원단',
  F43: '직조 원단',
  F44: '나무껍질',
  F45: '목재 나무 판재',
  F46: '목재 가공목',
  F47: '목재 나무 무늬목',
  X01: '금속',
  X02: '유리',
  X03: '보석',
  X04: '액체',
  X05: '고분자',
  X06: '피부',
}
const terms: Record<string, string> = {
  oak: '오크 참나무',
  black: '검정 검은',
  white: '흰색 흰',
  red: '붉은 빨간',
  wet: '젖은',
  dry: '마른',
  rusty: '녹슨',
  worn: '마모',
  cracked: '금이 간 균열',
  damaged: '손상',
  weathered: '풍화',
  painted: '도장',
  dirty: '오염',
  clean: '깨끗한',
  floor: '바닥',
  wall: '벽',
  ground: '땅 지면',
  brick: '벽돌',
  wood: '목재 나무',
  marble: '대리석',
}

export function dimensions(extentM: MaterialSummary['extentM']) {
  return extentM ? extentM.map((n) => +n.toPrecision(5)).join(' × ') + ' m' : '치수 확인 필요'
}

/** Index immutable summaries once. Only explicit resolution can access the recipe provider. */
export function createMaterialLibrary(source: LibrarySource) {
  const entries = source.entries.map((e) => {
    const family = aliases[e.family] ?? e.family
    const tokens = [e.id, e.category, ...e.condition]
      .join(' ')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
    const provider = e.family.startsWith('X') ? '추가 재료' : 'Poly Haven'
    const keywords = [
      e.use,
      e.id,
      e.label,
      e.family,
      family,
      provider,
      e.route,
      e.category,
      ...e.condition,
      e.primary,
      e.secondary,
      e.join,
      ...e.response,
      dimensions(e.extentM),
      'seed 시드 value surface 표면',
      e.extentM ? '편집 가능' : '초안',
      '품질 미검증',
      ...tokens.map((token) => terms[token]),
    ]
      .join(' ')
      .toLowerCase()
    return { ...e, familyLabel: family, provider, keywords }
  })
  const byUse = new Map(entries.map((entry) => [entry.use, entry]))
  if (byUse.size !== entries.length) throw Error('재료 라이브러리에 같은 버전의 함수가 두 개 있습니다.')
  return {
    entries,
    get: (use: string) => byUse.get(use),
    search(query: string) {
      const q = query.trim().toLowerCase()
      if (!q) return entries
      const parts = q.split(/\s+/)
      const hits = entries.filter((item) => parts.every((part) => item.keywords.includes(part)))
      const match = hits.findIndex(
        (item) => item.id === q || item.use === q || item.label.toLowerCase() === q,
      )
      if (match > 0) hits.unshift(...hits.splice(match, 1))
      return hits
    },
    variants: source.variants,
    resolve(use: string, variant?: string) {
      const entry = byUse.get(use)
      if (!entry) throw Error('등록되지 않은 재료입니다. ' + use)
      const file = source.open(use, variant)
      if (
        file.catalog?.use !== use ||
        JSON.stringify(file.catalog.extentM) !== JSON.stringify(entry.extentM) ||
        (variant && file.catalog.variant !== variant)
      )
        throw Error(use + ' 요청한 원본과 제공된 재료의 판이나 치수가 다릅니다.')
      return file
    },
  }
}
export type MaterialLibrary = ReturnType<typeof createMaterialLibrary>
export type LibraryItem = MaterialLibrary['entries'][number]
const libraries = new WeakMap<Editor, MaterialLibrary>()
/** Install the host-approved provider before opening material tools in this project. */
export function registerMaterialLibrary(editor: Editor, library: MaterialLibrary) {
  if (libraries.has(editor)) throw Error('이미 라이브러리가 등록된 프로젝트입니다.')
  libraries.set(editor, library)
}
export function libraryFor(editor: Editor, fallback: MaterialLibrary) {
  if (!libraries.has(editor)) libraries.set(editor, fallback)
  return libraries.get(editor)!
}
