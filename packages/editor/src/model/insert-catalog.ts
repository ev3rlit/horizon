import { monitorPanels } from '../panels/training'
import { spellimalsCanvas, factory, nameOf, type CanvasLibrary, type Recipe } from '../panels/recipes'
import type { DefinitionRef } from '../panels/definition'
import { builtins, type PanelRegistry } from './registry'

export type Choice = {
  key: string
  title: string
  terms: string
  item: DefinitionRef
  recipe?: Recipe
  count?: number
  detail?: string
}
type Folder = { key: string; title: string; children: Entry[]; count: number }
type Entry = Folder | Choice
export type InsertRow = {
  entry: Entry
  depth: number
  parent?: string
  expanded?: boolean
  heading?: string
  position: number
  siblings: number
}

// Presentation only. Imported declarations cannot claim a built-in category by imitating its ID.
const categories = [
  ['world', '월드 편집', ['viewport', 'hierarchy', 'inspector', 'declaration', 'plan-review']],
  ['scene', '환경과 연출', ['terrain', 'atmosphere', 'assets', 'shader', 'timeline']],
  [
    'game',
    '게임플레이',
    [
      'game-hierarchy',
      'entity-inspector',
      'component-editor',
      'rules',
      'rule-editor',
      'rule-graph',
      'signals',
      'ui',
      'reactive-context',
    ],
  ],
  [
    'run',
    '실행과 진단',
    [
      'play',
      'profiler',
      'runtime-inspector',
      'execution-trace',
      'execution-metrics',
      'console',
      'problems',
    ],
  ],
] as const
const sampleIds = ['rl-hand', 'rl-replay', 'rl-fork', 'rl-trainer', 'rl-compare', 'rl-evaluation']
const learning = [
  ['monitor', '학습 모니터링', monitorPanels.map((p) => p.id)],
  ['inspect', '환경 디버깅', ['rl-decisions', 'rl-observation', 'rl-mask', 'rl-seats', 'rl-rewards']],
  ['utility', '실행 관리', ['rl-source', 'rl-control', 'rl-checks']],
] as const

const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_.-]/g, '')
const collator = new Intl.Collator('ko', { numeric: true })
const compare = (a: Choice, b: Choice) =>
  collator.compare(a.title, b.title) || collator.compare(a.key, b.key)
function folder(id: string, title: string, children: Entry[]): Folder {
  return {
    key: 'folder/' + id,
    title,
    children,
    count: children.reduce((n, c) => n + ('children' in c ? c.count : 1), 0),
  }
}

// The largest supported custom library has 256 definitions. Partition by sorted
// range, even if every name begins with the same syllable or belongs to one ID.
function ranges(id: string, items: Choice[]): Entry[] {
  const size = 16
  if (items.length <= size) return items
  const result: Folder[] = []
  const label = (entry: Choice) => (entry.detail ? nameOf(entry.item) : entry.title)
  for (let i = 0; i < items.length; i += size) {
    const part = items.slice(i, i + size)
    const first = label(part[0]),
      last = label(part[part.length - 1])
    result.push(folder(id + '/' + i, first === last ? first : first + ' – ' + last, part))
  }
  return result
}

export function insertCatalog(registry: PanelRegistry, library: CanvasLibrary) {
  const items = new Map<string, Choice>()
  const standard = new Map<string, Choice>()
  const custom: Choice[] = []
  const templates: Choice[] = []
  const saved: Choice[] = []
  const examples: Choice[] = []
  const names = new Map<string, number>()
  const add = (choice: Choice) => {
    items.set(choice.key, choice)
    names.set(choice.title, (names.get(choice.title) ?? 0) + 1)
  }
  for (const item of registry.all()) {
    const choice = {
      key: 'tool/' + nameOf(item),
      title: item.title,
      item,
      terms: normalize(
        item.title +
          ' ' +
          item.id +
          ' ' +
          (sampleIds.includes(item.id)
            ? '예제'
            : item.renderer === 'training'
              ? '강화학습 training rl'
              : ''),
      ),
    }
    add(choice)
    if (builtins.includes(item)) standard.set(item.id, choice)
    else custom.push(choice)
  }
  for (const recipe of library.all) {
    const { members } = library.get(recipe)
    const choice = {
      key: 'recipe/' + nameOf(recipe),
      title: recipe.title,
      item: recipe,
      recipe,
      count: members.length,
      terms: normalize(
        [
          recipe.title,
          recipe.id,
          recipe === spellimalsCanvas ? '예제' : '템플릿 레이아웃',
          ...members.map((m) => registry.get(m.panel.id, m.panel.version).title),
        ].join(' '),
      ),
    }
    add(choice)
    if (recipe === spellimalsCanvas) examples.push(choice)
    else if (factory.includes(recipe)) templates.push(choice)
    else saved.push(choice)
  }
  for (const choice of items.values()) {
    if ((names.get(choice.title) ?? 0) > 1) choice.detail = nameOf(choice.item)
    else if (choice.item.version > 1) choice.detail = 'v' + choice.item.version
  }

  function section([id, title, ids]: readonly [string, string, readonly string[]]) {
    const members: Choice[] = []
    for (const key of ids) {
      const choice = standard.get(key)
      if (!choice) continue
      standard.delete(key)
      choice.terms += normalize(title)
      members.push(choice)
    }
    return folder(id, title, members)
  }
  const roots = categories.map(section)
  roots.push(folder('training', '강화학습', learning.map(section)))
  const demo = section(['spellimals', 'Spellimals', sampleIds])
  if (standard.size)
    roots.push(folder('other', '기타 오브젝트', ranges('other', [...standard.values()].sort(compare))))
  if (custom.length)
    roots.push(folder('custom', '사용자 오브젝트', ranges('custom', custom.sort(compare))))
  const children: Entry[] = [...templates]
  if (saved.length) children.push(folder('saved', '사용자 템플릿', ranges('saved', saved.sort(compare))))
  roots.push(folder('templates', '레이아웃 템플릿', children))
  roots.push(
    folder('examples', '예제', [folder('spellimals', 'Spellimals', [...examples, ...demo.children])]),
  )
  return { roots, items }
}
type Catalog = ReturnType<typeof insertCatalog>
function searchRows(catalog: Catalog, query: string) {
  const terms = query.split(/\s+/).map(normalize)
  const primary: Choice[] = [],
    examples: Choice[] = [],
    tools: Choice[] = [],
    related: Choice[] = []
  const name = normalize(query)
  for (const item of catalog.items.values()) {
    if (!terms.every((t) => item.terms.includes(t))) continue
    if (item.recipe === spellimalsCanvas || sampleIds.includes(item.item.id)) examples.push(item)
    else if (!item.recipe) tools.push(item)
    else if (normalize(item.title).includes(name)) primary.push(item)
    else related.push(item)
  }
  examples.sort(
    (a, b) => Number(normalize(b.title).includes(name)) - Number(normalize(a.title).includes(name)),
  )
  const rows: InsertRow[] = []
  for (const [heading, group] of [
    ['템플릿', primary],
    ['오브젝트', tools],
    ['관련 템플릿', related],
    ['예제 · Spellimals', examples],
  ] as const) {
    group.forEach((entry, i) =>
      rows.push({
        entry,
        depth: 0,
        heading: i === 0 ? heading : undefined,
        position: i + 1,
        siblings: group.length,
      }),
    )
  }
  return rows
}

// Expand one branch at each level. Favorites are aliases, so they never
// displace items from their categories or duplicate global search results.
export function insertRows(
  catalog: Catalog,
  query: string,
  path: string[],
  favorites: string[],
  recent: string[],
) {
  if (query.trim()) return searchRows(catalog, query.trim())
  const roots = [...catalog.roots]
  const named = (keys: string[]) =>
    Array.from(new Set(keys))
      .map((key) => catalog.items.get(key))
      .filter((x) => x !== undefined)
  const stars = named(favorites)
  if (stars.length) roots.push(folder('favorites', '즐겨찾기', ranges('favorites', stars.sort(compare))))
  const latest = named(recent).slice(0, 8)
  if (latest.length) roots.push(folder('recent', '최근 사용', latest))
  const rows: InsertRow[] = []
  function visit(entries: Entry[], depth: number, parent?: string) {
    entries.forEach((entry, i) => {
      const expanded = 'children' in entry ? path[depth] === entry.key : undefined
      rows.push({ entry, depth, parent, expanded, position: i + 1, siblings: entries.length })
      if (expanded && 'children' in entry) visit(entry.children, depth + 1, entry.key)
    })
  }
  visit(roots, 0)
  return rows
}
