import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apiDescribe, apiFind, apiList, apiOverview } from '../src/api.js'
import { compileIndex } from '../src/compile.js'
import { guideDescribe, guideFind, guideOverview } from '../src/guide.js'
import { entry, withExports, workspace } from './fixture.js'

using space = workspace({
  'package.json': withExports({ '.': entry('index'), './beds': entry('beds') }),
  'src/beds.ts': `
    /** Look after beds.
     * @module */
    export type Amount = number | { ref: string }
    type Data = { readonly id: string; readonly soil?: 'clay' | 'sand'; readonly amount?: Amount }
    export type BedSpec = Partial<Omit<Data, 'id'>>
    export interface Handle<K extends string = string> { readonly kind: K }
    /** One bed. */
    class Bed {
      #secret = 1
      protected hidden() { return this.#secret }
      /** Plant a seed and get its handle. Seeds never share one.
       * @param name what to plant */
      plant(name: string, depth = 1): Handle<'Seed'> { void name; void depth; return { kind: 'Seed' } }
      remove(handle: Handle<'Seed'>, mode?: 'now' | 'later'): boolean { return !!handle && !mode }
      /** How many grow. */
      get size() { return 1 }
      static plant() { return new Bed() }
    }
    export type { Bed }
    export class Garden {
      constructor(readonly name: string) {}
      static open(name: string): Garden { return new Garden(name) }
      bed(id: string): Bed { void id; return new Bed() }
      grow() { return { size: 1, grow: (days: number) => days } }
    }
    /** Dig a bed. */
    export const bed = (id: string, spec: BedSpec = {}) => ({ kind: 'bed', id, spec }) as const
    export const plant = (seed: string) => seed
    function rows(count: number) {
      let used = 0
      /** Add one row. */
      function push(width: number, color?: string) { used += width; return !color }
      return Object.freeze({ push, get used() { return used }, count })
    }
    export type Rows = ReturnType<typeof rows>
    export const plot = () => ({ rows: (count: number) => rows(count), again: () => plot() })
    export const limits = { rows: 3 }
  `,
  'src/index.ts': `
    /** Everything together.
     * @module */
    export * as beds from './beds.js'
    export { Garden, type Bed as Plot } from './beds.js'
  `,
  'docs/guides/README.md':
    '# Guides\n\n## First steps\n\n- [Open](open.ko.md)\n\n## Later\n\n- [Water](care/water.ko.md)\n',
  'docs/guides/open.ko.md': [
    '# 정원 열기',
    '',
    '[다음](care/water.ko.md)',
    '',
    '정원을 열고 **밭**을 만듭니다. 그 뒤는 자유입니다.',
    '',
    '```ts',
    "import { Garden, bed as dig } from 'garden/beds'",
    "import * as all from 'garden/beds'",
    '# not a heading',
    "const garden = Garden.open('East')",
    '```',
    '',
    '## 밭 만들기',
    '',
    "`dig('West')`과 `all.plant('Oak')`을 씁니다.",
    '',
    '### 자세히',
    '',
    '깊이를 정합니다.',
    '',
    '## 닫기',
    '',
    '능력을 회수합니다.',
  ].join('\n'),
  'docs/guides/care/water.ko.md': '# 물 주기\n\n아침에 줍니다.\n',
  'docs/guides/studies/report.ko.md': '# 측정 보고\n',
})
const index = compileIndex(space.root)
const ids = (query: Parameters<typeof apiFind>[1]) => apiFind(index, query)!.items.map(({ id }) => id)
const page = { limit: 5, offset: 0 }
type Lines = Partial<Record<'constructors' | 'static' | 'methods' | 'properties' | 'guides', string[]>>
type Answer = Lines & {
  id: string
  kind: string
  import?: string
  parameters?: Record<string, string>
}
const one = (name: string) => {
  const { items, missing } = apiDescribe(index, [name])
  assert.deepEqual([items.length, missing], [1, []], name)
  return items[0] as Answer
}

test('A value whose class is only a type still shows its methods', () => {
  const bed = one('Bed')
  assert.equal(bed.id, 'garden/beds#Bed')
  assert.match(bed.import!, /^Type only/)
  assert.equal(bed.constructors, undefined)
  assert.deepEqual(bed.methods, [
    "plant(name: string, depth: number = 1): Handle<'Seed'> — Plant a seed and get its handle.",
    "remove(handle: Handle<'Seed'>, mode?: 'now' | 'later'): boolean",
  ])
  assert.deepEqual(bed.properties, ['readonly size: number'])
  assert.ok(!JSON.stringify(index).includes('secret') && !JSON.stringify(index).includes('hidden'))
})

test('A reader can follow a returned handle to the call that takes it', () => {
  const { items, types } = apiDescribe(index, ['Bed.plant', 'Bed.remove'])
  assert.deepEqual(
    items.map(({ id }) => id),
    ['garden/beds#Bed.plant@instance', 'garden/beds#Bed.remove@instance'],
  )
  assert.deepEqual((items[0] as Answer).parameters, { name: 'what to plant' })
  assert.deepEqual(types, [
    {
      id: 'garden/beds#Handle',
      text: 'interface Handle<K extends string = string> { readonly kind: K }',
    },
  ])
  // The path a reader already uses keeps working.
  assert.equal(one('garden#Plot.remove').id, 'garden/beds#Bed.remove@instance')
})

test('A class separates what belongs to it from what belongs to its values', () => {
  const garden = one('Garden')
  assert.equal(garden.import, undefined)
  assert.deepEqual(garden.constructors, ['new Garden(name: string): Garden'])
  assert.deepEqual(garden.static, ['Garden.open(name: string): Garden'])
  assert.deepEqual(garden.properties, ['readonly name: string'])
  assert.equal(one('Garden.open').kind, 'method')
})

test('Fields of a computed type are listed where the type is mentioned', () => {
  const { types } = apiDescribe(index, ['garden/beds#bed'])
  assert.deepEqual(types, [
    {
      id: 'garden/beds#BedSpec',
      text: "type BedSpec = Partial<Omit<Data, 'id'>>",
      properties: ['readonly soil?: "clay" | "sand"', 'readonly amount?: Amount'],
    },
  ])
  assert.equal(apiDescribe(index, ['BedSpec.amount']).types[0].id, 'garden/beds#Amount')
})

test('Unnamed objects can be followed call by call', () => {
  const plot = one('plot()')
  assert.match(plot.import!, /^Unnamed/)
  assert.equal(plot.methods![0], 'rows(count: number): Rows')
  assert.deepEqual(one('Rows').methods, ['push(width: number, color?: string): boolean — Add one row.'])
  assert.deepEqual(one('Garden.grow()').methods, ['grow(days: number): number'])
  assert.equal(one('limits').kind, 'constant')
})

test('The exact name comes first and a bare name also points to members', () => {
  assert.deepEqual(
    ids({ query: 'plant', ...page })
      .slice(0, 2)
      .sort(),
    ['garden/beds#Bed.plant@instance', 'garden/beds#plant'],
  )
  assert.deepEqual(ids({ query: 'plant', kind: 'method', ...page }), ['garden/beds#Bed.plant@instance'])
  assert.deepEqual(ids({ accepts: 'Handle', ...page }), ['garden/beds#Bed.remove@instance'])
  assert.deepEqual(ids({ returns: 'Handle', ...page }), ['garden/beds#Bed.plant@instance'])
  const { items, also } = apiDescribe(index, ['plant'])
  assert.deepEqual(
    items.map(({ id }) => id),
    ['garden/beds#plant'],
  )
  assert.deepEqual(also, { plant: 'garden/beds#Bed.plant@instance' })
  assert.equal(one('remove').id, 'garden/beds#Bed.remove@instance')
  assert.deepEqual(apiDescribe(index, ['nothing']).missing, ['nothing'])
  // `Plot` is what the root module calls the bed.
  const within = apiDescribe(index, ['Plot.remove', 'garden#Plot.plant', 'bed'], 'beds')
  assert.deepEqual(
    within.items.map(({ id }) => id),
    ['garden/beds#Bed.plant@instance', 'garden/beds#bed'],
    'A name that states its module keeps it',
  )
  assert.deepEqual(within.missing, ['Plot.remove'])
})

test('Pages join into the whole result', () => {
  const all = ids({ query: 'bed', limit: 100, offset: 0 })
  assert.ok(all.length > 5)
  const parts = [0, 2, 4, 6, 8, 10, 12].flatMap((offset) => ids({ query: 'bed', limit: 2, offset }))
  assert.deepEqual(parts, all.slice(0, 14))
  assert.equal(new Set(all).size, all.length)
})

test('A module lists its functions, acting values, types and constants', () => {
  assert.deepEqual(apiOverview(index), [
    { module: 'garden', summary: 'Everything together.', functions: 4, types: 2, constants: 1 },
    { module: 'garden/beds', summary: 'Look after beds.', functions: 4, types: 6, constants: 1 },
  ])
  const beds = apiList(index, 'beds')!
  assert.deepEqual(Object.keys(beds.objects!), ['Bed', 'Garden', 'Rows'])
  assert.deepEqual(beds.objects!.Bed, { summary: 'One bed.', methods: 'plant, remove' })
  assert.deepEqual(beds.types, { undescribed: 'Amount, BedSpec, Handle' })
  assert.deepEqual(beds.constants, { limits: '{ rows: number; }' })
  assert.equal(apiList(index, 'sky'), undefined)
})

test('Every reference in the index leads somewhere', () => {
  const known = new Set(index.types.map(({ id }) => id))
  const used = [
    ...index.functions.flatMap(({ types }) => types),
    ...index.constants.flatMap(({ types }) => types),
    ...index.types.flatMap(({ types, members }) => [...types, ...members.flatMap((m) => m.types)]),
  ]
  assert.deepEqual(
    used.filter((id) => !known.has(id)),
    [],
  )
})

test('Guides keep the order and the topics of their table of contents', () => {
  assert.deepEqual(guideOverview(index), [
    { topic: 'First steps', guides: { open: '정원 열기: 정원을 열고 밭을 만듭니다.' } },
    { topic: 'Later', guides: { 'care/water': '물 주기: 아침에 줍니다.' } },
  ])
})

test('A guide opens whole or by section, with the sections below it', () => {
  const { guides, missing } = guideDescribe(index, ['open#2', 'water', 'open#9', 'gone'])
  assert.match(guides[0].text, /^## 밭 만들기[\s\S]*### 자세히\n\n깊이를 정합니다\.$/)
  assert.equal(guides[1].text, '# 물 주기\n\n아침에 줍니다.')
  assert.deepEqual(missing, ['open#9', 'gone'])
})

test('A guide is found by Korean words and by the names its code uses', () => {
  const found = (query: string) => guideFind(index, { query, ...page }).items.map(({ id }) => id)
  assert.equal(found('능력')[0], 'open#4', 'A particle follows the word')
  assert.deepEqual(found('dig').slice(0, 2).sort(), ['open#1', 'open#2'])
  assert.deepEqual(
    index.guides[0].sections.map(({ uses }) => uses),
    [
      // An import and the prefix of a method are not separate uses.
      ['garden/beds#Garden.open'],
      ['garden/beds#bed', 'garden/beds#plant'],
      [],
      [],
    ],
  )
  assert.deepEqual(one('garden/beds#plant').guides, ['open#2 밭 만들기'])
})
