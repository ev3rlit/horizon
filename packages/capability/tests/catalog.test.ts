import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { apiDescribe } from '../src/api.js'
import { compileIndex } from '../src/compile.js'
import { exampleFind } from '../src/example-query.js'
import { compareAt } from '../src/references.js'
import type { Catalog } from '../src/schema.js'
import { workspace } from './fixture.js'

const calls = ({ entries, sites }: Catalog, example: string, id: string) =>
  entries
    .find((e) => e.id === example)!
    .routes.flatMap((route) => {
      const site = sites[route.site]
      return site.target.kind === 'api' && site.target.id === id
        ? [{ ...route, ...site, target: site.target }]
        : []
    })

test('I1 · Compiler projects retain complete calls independently of display snippets', () => {
  const root = resolve(import.meta.dirname, '../../..')
  const index = compileIndex(root)
  const { catalog } = index
  const { sites, entries } = catalog
  assert.equal(entries.length, 18)
  const guide = index.guides.find((g) => g.id === 'presentation/morphing')!
  for (const [name, key, example] of [
    ['morph.sites', 'sites', 'modeling/morph-hose'],
    ['morph.offset', 'offset', 'modeling/morph-hose'],
    ['morph.compile', 'compile', 'modeling/morph-hose'],
    ['morph.capture', 'capture', 'modeling/morph-hose'],
    ['morph.bridge', 'bridge', 'modeling/morph-sleeve'],
    ['deform.bindBridge', 'bind-bridge', 'modeling/morph-sleeve'],
    ['deform.mapVertices', 'map-vertices', 'modeling/morph-sleeve'],
  ]) {
    const api = '@everlight/deformation#' + name
    const [detail] = apiDescribe(index, [api]).items
    assert.ok(detail?.exampleRefs?.includes(example), api)
    assert.ok(detail.guideRefs?.includes(guide.id + '#' + key), api)
    assert.ok(guide.sections.find((s) => s.links.key === key)?.links.exampleRefs.includes(example), api)
    assert.ok(
      detail.examples?.some((e) => e.file.startsWith('examples/procedural-morphing/')),
      api,
    )
    assert.ok(detail.returns && 'parameters' in detail, api)
    const [signature] = index.functions.find((f) => f.id === api)!.signatures
    assert.deepEqual(
      Object.keys(detail.parameters ?? {}),
      signature.parameters.map((p) => p.name),
      api,
    )
    const found = exampleFind(index, { api, offset: 0, limit: 10 })
    assert.ok('items' in found, api)
    const call = found.items.find((row) => row.id === example)?.call
    assert.equal(call?.api, api)
    assert.equal(call?.state, 'candidate', api)
  }
  assert.ok(
    calls(catalog, 'modeling/giraffe-growth', '@everlight/deformation#deform.mapVertices').length,
  )
  assert.ok(calls(catalog, 'modeling/giraffe-throat', '@everlight/deformation#deform.bindBridge').length)
  for (const id of ['modeling/giraffe', 'modeling/motorcycle']) {
    assert.ok(calls(catalog, id, 'everlight-engine/modeling#modelAssemblySource').length, id)
  }
  assert.ok(
    calls(catalog, 'rendering/materials/sphere', '@everlight/rendering/material#createMaterialGraph')
      .length,
  )
  for (const api of ['bakeMaterial', 'materialSource']) {
    assert.ok(
      calls(catalog, 'rendering/materials/finish', '@everlight/rendering/material#' + api).length,
    )
  }
  assert.equal(new Set(entries.map((e) => e.project)).size, 5)
  assert.equal(JSON.stringify(index).includes(root), false)
  assert(sites.every((s, i) => !i || compareAt(sites[i - 1].at, s.at) < 0))
  const terrain = '@everlight/rendering/features#terrain'
  const sources = sites
    .filter((s) => s.target.kind === 'api' && s.target.id === terrain)
    .map((s) => s.at.file)
  assert.deepEqual(
    sources,
    ['sky/stage', 'terrain/range', 'water/stage'].map((s) => 'examples/rendering/' + s + '.ts'),
  )
  const calm = calls(catalog, 'rendering/water/calm', terrain)[0]
  const shore = calls(catalog, 'rendering/water/shore', terrain)[0]
  assert.equal(calm.site, shore.site)
  assert.equal(calm.state, 'excluded')
  assert.equal(shore.state, 'candidate')
  assert.equal(calm.guards[0].expression, 'ground')
  assert.equal(calm.guards[0].branch, 'then')
  assert.equal(sites[calm.through[0]].target.kind, 'local')
  assert.deepEqual(
    calls(catalog, 'rendering/water/calm', '@everlight/rendering/features#waterShading')[0].at,
    { file: 'examples/rendering/water/calm.scene.ts', line: 23, column: 5 },
  )
  assert.equal(
    calls(catalog, 'rendering/sky/alien', '@everlight/rendering/features#cloudLayer')[0].at.line,
    41,
  )
  assert.equal(calls(catalog, 'passage', '@everlight/rendering#pass.image').length, 5)
  assert.equal(
    calls(catalog, 'passage', '@everlight/rendering#define')[0].target.via,
    '@everlight/rendering#render.define',
  )
  assert.equal(calls(catalog, 'passage', '@everlight/rendering/features#temporalResolve').length, 0)
  assert(
    index.functions.every(
      (f) => f.examples.length <= 2 && f.examples.every((e) => e.code.length <= 160),
    ),
  )
  for (const method of ['grant', 'revoke', 'readGrants']) {
    const actions = calls(
      catalog,
      'deskwar/gather',
      'everlight-engine/gameplay#AbilitySystem.' + method + '@instance',
    )
    assert(
      actions.some((s) => s.at.file === 'examples/deskwar/battle.ts'),
      method,
    )
  }
})

const config = JSON.stringify({
  compilerOptions: {
    module: 'ESNext',
    moduleResolution: 'Bundler',
    strict: true,
    types: [],
    paths: { garden: ['../src/index.ts'] },
  },
  include: ['*.ts'],
})
const catalogFile = JSON.stringify({
  version: 1,
  projects: [{ project: 'examples/tsconfig.json', entries: [{ file: 'seed.scene.ts' }] }],
})

test('I1 · Imports, re-exports and object shorthand must resolve to the same declaration', () => {
  using space = workspace({
    'src/index.ts': 'export function plant() {}\nexport const kit={plant}',
    'examples/tsconfig.json': config,
    'examples/catalog.json': catalogFile,
    'examples/barrel.ts': "export {plant as sow} from 'garden'",
    'examples/seed.scene.ts': `
      import { sow } from './barrel'
      import * as all from 'garden'
      import { kit as tools } from 'garden'
      function plant() { return 0 }
      function unused() { sow() }
      function loop(){ if (Math.random()) loop() }
      const key = 'plant'
      export default [sow(), all.plant(), tools.plant(), plant(), 'plant()', loop(), tools[key]()]
    `,
  })
  const { catalog } = compileIndex(space.root)
  const found = calls(catalog, 'seed', 'garden#plant')
  assert.deepEqual(
    found.map((s) => s.target.via),
    ['garden#plant', 'garden#plant', 'garden#kit.plant'],
  )
  assert.equal(catalog.entries[0].incomplete.length, 2, 'recursive call and computed key')
  assert(catalog.sites.some((s) => s.target.kind === 'local' && s.target.id.endsWith('#plant')))
  space.write({
    'examples/tsconfig.json': JSON.stringify({
      compilerOptions: { types: [], module: 'ESNext', moduleResolution: 'Bundler' },
      include: ['*.ts'],
    }),
    'examples/node_modules/garden/index.d.ts': 'export declare function plant():void',
    'examples/seed.scene.ts': "import {plant} from 'garden'\nexport default plant()",
  })
  assert.equal(calls(compileIndex(space.root).catalog, 'seed', 'garden#plant').length, 0)
})

test('I1 · An absent input, an explicit undefined and an unresolved spread have different evidence', () => {
  using space = workspace({
    'src/index.ts': 'export function plant() {}',
    'examples/tsconfig.json': config,
    'examples/catalog.json': catalogFile,
    'examples/seed.scene.ts': `
      import { plant } from 'garden'
      type Bed={ground?:boolean|null}
      function dig({ground=false}:Bed) { return ground && plant() }
      declare function dynamic():Bed
      const key = Math.random()
      let input:Bed={}
      input=dynamic()
      const changed:Bed={}
      changed.ground=true
      export default [dig({}),dig({ground:undefined}),dig({ground:null}),dig({ground:true}),
        dig({...dynamic()}),dig({[key]:true}),dig(input),dig(changed),dig({...dynamic(),ground:true})]
    `,
  })
  const { catalog } = compileIndex(space.root)
  const inputs = catalog.entries[0].routes.flatMap((route) => route.inputs.map((i) => i.state))
  assert.deepEqual(inputs, [
    'omitted',
    'present',
    'present',
    'present',
    'unknown',
    'unknown',
    'unknown',
    'unknown',
    'present',
  ])
  const actions = calls(catalog, 'seed', 'garden#plant')
  assert.deepEqual(
    actions.map((a) => a.state),
    [
      'excluded',
      'excluded',
      'excluded',
      'candidate',
      'unknown',
      'unknown',
      'unknown',
      'unknown',
      'candidate',
    ],
  )
  assert.equal(new Set(actions.map((a) => a.site)).size, 1)
})

test('I1 · Chained calls keep the factory, the member and an unresolved returned function separate', () => {
  using space = workspace({
    'src/index.ts': [
      'export function pot() { return { water() {} } }',
      'export function seed() { return () => 1 }',
    ].join('\n'),
    'examples/tsconfig.json': config,
    'examples/catalog.json': catalogFile,
    'examples/seed.scene.ts': [
      "import { pot, seed } from 'garden'",
      'export default [pot().water(), seed()()]',
    ].join('\n'),
  })
  const { catalog } = compileIndex(space.root)
  assert.deepEqual(
    catalog.sites.map(({ at, target }) => [at.column, target.kind === 'api' ? target.id : target.kind]),
    [
      [17, 'garden#pot'],
      [23, 'garden#pot().water'],
      [32, 'garden#seed'],
      [38, 'unknown'],
    ],
  )
  assert.deepEqual(catalog.entries[0].incomplete, [catalog.sites[3].at])
})

test('I1 · Property writes through aliases invalidate literals and a braced return guards later calls', () => {
  using space = workspace({
    'src/index.ts': 'export function plant() {}',
    'examples/tsconfig.json': config,
    'examples/catalog.json': catalogFile,
    'examples/seed.scene.ts': `
      import { plant } from 'garden'
      type Bed = {ground?:boolean}
      function dig({ground}: Bed) { if (!ground) { return } plant() }
      const bed: Bed = {}
      const alias = bed
      const second = alias
      second.ground = true
      export default [dig(bed), dig({}), dig({ground:true})]
    `,
  })
  const { catalog } = compileIndex(space.root)
  assert.deepEqual(
    catalog.entries[0].routes.flatMap((route) => route.inputs.map((input) => input.state)),
    ['unknown', 'omitted', 'present'],
  )
  const actions = calls(catalog, 'seed', 'garden#plant')
  assert.deepEqual(
    actions.map((action) => action.state),
    ['unknown', 'excluded', 'candidate'],
  )
  assert.equal(actions[0].guards[0].expression, '!ground')
  assert.equal(actions[0].guards[0].branch, 'else')
})
