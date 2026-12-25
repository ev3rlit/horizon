import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { workspace } from './fixture.js'

const main = resolve(import.meta.dirname, '../src/main.ts')
const build = (root: string) =>
  spawnSync(
    process.execPath,
    ['--import', import.meta.resolve('tsx'), main, '--root', root, '--output', 'dist/functions.json'],
    {
      encoding: 'utf8',
    },
  )

test('A failed build keeps the last complete index', () => {
  using space = workspace({ 'src/index.ts': 'export function a(): void {}' })
  const output = join(space.root, 'dist/functions.json')
  const first = build(space.root)
  assert.equal(first.status, 0, first.stderr)
  const kept = readFileSync(output, 'utf8')
  space.write({ 'src/index.ts': `export * from './gone.js'\nexport { b } from './gone.js'` })
  const second = build(space.root)
  assert.equal(second.status, 1)
  assert.match(second.stderr, /symbol · garden#b/)
  assert.equal(readFileSync(output, 'utf8'), kept)
  assert.deepEqual(readdirSync(join(space.root, 'dist')), ['functions.json'])
})

test('The first build creates its folder', () => {
  using space = workspace({ 'src/index.ts': 'export function a(): void {}' })
  assert.ok(!existsSync(join(space.root, 'dist')))
  assert.equal(build(space.root).status, 0)
  writeFileSync(join(space.root, 'dist/functions.json'), 'damaged')
  assert.equal(build(space.root).status, 0, 'A damaged index is only output')
})
