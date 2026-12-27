import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { canonical } from '../src/canonical.js'
import { compileIndex, IndexError } from '../src/compile.js'
import { collectGuides } from '../src/guides.js'
import { hashContent } from '../src/hash.js'
import { publishIndex } from '../src/publish.js'
import { indexSchema } from '../src/schema.js'
import { API } from '../src/typescript.js'
import { workspace } from './fixture.js'

const guide = [
  '# Garden',
  '## Plant seeds',
  '<!-- everlight {"key":"sow","exampleRefs":["seed"],"keywords":["seed"]} -->',
  '<!-- excerpt {"file":"examples/seed.scene.ts","from":1,"to":1} -->',
  '```ts',
  "import { plant } from 'garden'",
  '```',
  'Use `plant()`.',
  '',
].join('\n')
const page = 'docs/guides/garden.ko.md'
const catalog = 'examples/catalog.json'
const settings =
  '{"version":1,"projects":[{"project":"examples/tsconfig.json","entries":[{"file":"seed.scene.ts"}]}]}'
const files = {
  'src/index.ts': 'export function plant() { return 1 }',
  'examples/tsconfig.json':
    '{"compilerOptions":{"paths":{"garden":["../src/index.ts"]},"types":[]},"include":["*.ts"]}',
  'examples/seed.scene.ts':
    "import { plant } from 'garden'\r\nthrow Error('never run the module')\r\nexport default plant()",
  [catalog]: settings,
  [page]: guide,
}

test('I2 · Stable keys survive section movement. Equal inputs publish identical UTF-8 bytes', () => {
  using space = workspace(files)
  const dest = join(space.root, 'build', 'index.json')
  function build() {
    const value = compileIndex(space.root)
    publishIndex(dest, value)
    const bytes = readFileSync(dest, 'utf8')
    const parsed = indexSchema.parse(JSON.parse(bytes))
    const { hash, ...body } = parsed
    assert.equal(hashContent(body), hash)
    return { bytes, key: value.guides[0].sections.find((s) => s.links.key === 'sow')! }
  }
  const first = build()
  assert.deepEqual(build(), first)
  space.write({ [page]: guide.replace('## Plant seeds', '## New\n\n## Plant seeds') })
  const moved = build()
  assert.notEqual(moved.key.line, first.key.line)
  assert.equal(moved.key.text, first.key.text)
  assert.deepEqual(moved.key.uses, ['garden#plant'])
  assert(!moved.key.text.includes('<!--'))
  assert.equal(
    canonical({ '10': true, '2': false, nested: [{ b: 2, a: 1 }] }),
    '{"10":true,"2":false,"nested":[{"a":1,"b":2}]}',
  )
})

test('I2 · Invalid references and interrupted writes never replace the last complete file', () => {
  using space = workspace(files)
  const output = join(space.root, 'build', 'index.json')
  const first = compileIndex(space.root)
  publishIndex(output, first)
  const bytes = readFileSync(output)
  const unchanged = () => {
    assert.deepEqual(readFileSync(output), bytes)
    assert.deepEqual(readdirSync(join(space.root, 'build')), ['index.json'])
  }
  symlinkSync(join(space.root, 'src/index.ts'), join(space.root, 'examples/escape.ts'))
  for (const [name, text] of [
    [page, guide.replace('["seed"]', '["gone"]')],
    [page, guide.replace('"sow"', '"sow","apiRefs":["garden#missing"]')],
    [page, guide.replace('"sow"', '"sow","bad":1')],
    [page, guide + '## Again\n<!-- everlight {"key":"sow"} -->'],
    [page, guide.replace('import {', 'import  {')],
    [page, guide.replace('"to":1', '"to":12')],
    [page, guide.replace('examples/seed.scene.ts', 'examples/escape.ts')],
    [page, guide.replace('examples/seed.scene.ts', 'examples/../src/index.ts')],
    [catalog, settings.replace('seed.scene.ts', 'no.scene.ts')],
    [catalog, settings.replace('{"file"', '{"file":"seed.scene.ts"},{"file"')],
    [catalog, settings.replace('"file"', '"export":"missing","file"')],
  ]) {
    space.write({ [name]: text })
    assert.throws(() => publishIndex(output, compileIndex(space.root)), IndexError)
    unchanged()
    space.write({ [name]: files[name as keyof typeof files] })
  }
  for (const bad of [999, -1]) {
    const broken = structuredClone(first)
    broken.catalog.entries[0].routes[0].site = bad
    assert.throws(() => publishIndex(output, broken), IndexError)
    unchanged()
  }
  assert.throws(
    () =>
      publishIndex(output, first, (fd) => {
        writeFileSync(fd, '{')
        throw Error('write failed')
      }),
    /write failed/,
  )
  unchanged()
  const empty = join(space.root, 'build', 'empty.json')
  assert.throws(() => publishIndex(empty, { ...first, hash: 'sha256:' + 'f'.repeat(64) }), IndexError)
  assert(!existsSync(empty))
  unchanged()
})

test('I2 · Only references with a binding are mentions. Code cannot declare metadata', () => {
  using space = workspace({
    ...files,
    [page]: [
      '# Garden',
      '## Start',
      '```ts',
      "import { plant } from 'garden'",
      "const label = 'plant'",
      'const data = { plant: 2 }',
      '// plant()',
      'function run(plant:()=>void) { plant() }',
      '```',
      '`plant.draw`',
      '```md',
      '<!-- everlight {"key":"false"} -->',
      '```',
      '## Next',
      '<!-- everlight {"key":"ok","apiRefs":["garden#plant"]} -->',
      '```ts',
      "import { plant } from 'garden'",
      'plant()',
      '```',
    ].join('\n'),
  })
  const [, first, second] = compileIndex(space.root).guides[0].sections
  assert.deepEqual(first.uses, [])
  assert(!first.links.key)
  assert.deepEqual(
    second.links.mentions.map((m) => m.basis),
    ['explicit'],
  )
})

test('I2 · An explicit API reference reaches the legacy uses list even without code fences', () => {
  using space = workspace({
    ...files,
    [page]: '# Garden\n## Seed\n<!-- everlight {"key":"seed","apiRefs":["garden#plant"]} -->',
  })
  const section = compileIndex(space.root).guides[0].sections[1]
  assert.deepEqual(section.uses, ['garden#plant'])
  assert.deepEqual(
    section.links.mentions.map((mention) => mention.basis),
    ['explicit'],
  )
})

test('I2 · A valid example in the wrong section cannot replace a required release link', () => {
  const shore = 'docs/guides/rendering/shore.ko.md'
  const gather = 'docs/guides/gameplay/gameplay.ko.md'
  const section = (key: string, ...exampleRefs: string[]) =>
    '## ' + key + '\n<!-- everlight ' + JSON.stringify({ key, exampleRefs }) + ' -->'
  const water = 'rendering/water/shore'
  const text = [
    '# Shore',
    section('ground', 'rendering/terrain/valley', water),
    section('water', 'rendering/water/calm', 'rendering/sky/sunset', water),
    section('resolve', water, 'passage'),
    section('inspect', water),
  ].join('\n')
  using space = workspace({
    [shore]: text,
    [gather]: '# Play\n' + section('gather', 'deskwar/gather'),
  })
  const api = new API({ cwd: space.root })
  try {
    const build = () => collectGuides(api, space.root, new Map(), [], true)
    assert.equal(build().length, 2)
    space.write({ [shore]: text.replace('rendering/sky/sunset', 'passage') })
    assert.throws(
      build,
      /shore\.ko\.md:4: Missing required example rendering\/sky\/sunset in rendering\/shore#water/,
    )
    space.write({ [shore]: text, [gather]: '# Play\n' + section('gather', 'passage') })
    assert.throws(build, /gameplay\.ko\.md:2: Missing required example deskwar\/gather/)
  } finally {
    api.close()
  }
})
