import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { compileIndex } from '../../capability/src/compile.js'
import { runCli } from '../src/cli.js'
import { createRegistry } from '../src/index.js'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const read = (file: string) => readFileSync(resolve(root, file), 'utf8').replaceAll('\r\n', '\n')
const source = read('docs/guides/rendering/shore.ko.md')
// Also run against the format-2 P0 build, using the same questions and assertions.
const bytes = process.env.EVERLIGHT_API_INDEX
  ? read(process.env.EVERLIGHT_API_INDEX)
  : JSON.stringify(compileIndex(root))
const version = JSON.parse(bytes).schemaVersion
const registry = createRegistry()
async function query(...args: string[]) {
  const result = await runCli([...args, '--json'], registry, 'test', () => ({
    project: '.',
    permissions: ['read'],
    apiIndex: async () => bytes,
    read: () => assert.fail('the guide lookup opened a source file'),
  }))
  assert.equal(result.code, 0, result.stderr || result.stdout)
  return JSON.parse(result.stdout).value
}
const sections = {
  ground: ['검은 모래 지형', 'terrain.heights', 'deferredLighting()'],
  water: ['체적 구름과 물', 'cloudLayer()', 'waterShading()'],
  resolve: [
    '시간축 렌더링으로 교체',
    "render.remove('resolve.bilinear', 'feature')",
    'temporalResolve()',
  ],
}

async function openSection(address: string, key: keyof typeof sections) {
  const { guides } = await query('describe', 'guide', address)
  for (const term of sections[key]) assert.ok(guides[0].text.includes(term), address + ' ' + term)
  if (version === 3) {
    const stable = await query('describe', 'guide', 'rendering/shore#' + key)
    assert.equal(stable.guides[0].text, guides[0].text)
    assert.doesNotMatch(guides[0].text, /<!-- (everlight|excerpt) /)
  }
}

test('Q1: every search leads back to the substantive section in the first three hits', async () => {
  const queries = [
    ['검은 모래', 'ground'],
    ['체적 구름', 'water'],
    ['시간축 렌더링', 'resolve'],
    ['temporalResolve', 'resolve'],
  ] as const
  for (const [term, key] of queries) {
    const { items } = await query('find', 'guide', term, '--limit', '3')
    const hit = items.find(
      (item: { id: string; section: string }) =>
        item.id.startsWith('rendering/shore#') && item.section.startsWith(sections[key][0]),
    )
    assert.ok(hit, term + ' ' + JSON.stringify(items))
    await openSection(hit.id, key)
  }
})

test('Q2: the five public feature paths link to the correct instructions', async () => {
  const module = '@everlight/rendering/features'
  const keys = {
    terrain: 'ground',
    deferredLighting: 'ground',
    cloudLayer: 'water',
    waterShading: 'water',
    temporalResolve: 'resolve',
  } as const
  const result = await query('describe', 'api', Object.keys(keys).join(','), '--module', module)
  assert.equal(result.items.length, 5)
  for (const [name, key] of Object.entries(keys)) {
    const api = result.items.find(({ id }: { id: string }) => id === module + '#' + name)
    assert.ok(api, name)
    const address = api.guides.find((line: string) => line.includes(sections[key][0]))?.split(' ')[0]
    assert.ok(address, name)
    await openSection(address, key)
    if (version === 3) {
      assert.ok(api.guideRefs.includes('rendering/shore#' + key), name)
      assert.ok(!api.guideRefs.includes('rendering/shore#inspect'), 'terrain.draw is not an API')
    }
  }
})

function compareExcerpts(guide: string) {
  let count = 0
  for (const [, metadata, code] of guide.matchAll(/^<!-- excerpt (.+) -->\n```ts\n([\s\S]*?)\n```$/gm)) {
    const { file, from, to } = JSON.parse(metadata)
    assert.equal(file, 'examples/rendering/water/shore.ts')
    assert.equal(
      code,
      read(file)
        .split('\n')
        .slice(from - 1, to)
        .join('\n'),
      file + ':' + from,
    )
    count++
  }
  assert.equal(count, 5)
}
test('all quoted lines match the source, down to spaces, and standalone blocks run', () => {
  compareExcerpts(source)
  assert.throws(() => compareExcerpts(source.replace('  if (!ground)', ' if (!ground)')), /shore\.ts/)
  for (const guide of [source, read('docs/guides/gameplay/gameplay.ko.md').split('"key":"gather"')[1]]) {
    const block = guide.match(/^```js\n([\s\S]*?)\n```$/m)
    assert.ok(block)
    execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module'], {
      cwd: root,
      input: block[1],
      env: { ...process.env, TSX_TSCONFIG_PATH: resolve(root, 'examples/rendering/tsconfig.json') },
    })
  }
})
