import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compileIndex } from '../src/compile.js'
import { audit, surface } from '../src/surface.js'
import { workspace } from './fixture.js'

const publication = {
  name: 'garden',
  bin: { grow: './grow.mjs' },
  exports: { '.': { types: './dist/index.d.ts' }, './seeds.json': './seeds.json' },
}
test('The surface holds modules, members, assets and commands', () => {
  using space = workspace({
    'src/index.ts': `export function plant(): void {}
export type Seed = { size: number }
export interface Bed { water(): void; depth: number }
export type Text = string | { toString(): string }`,
  })
  const actual = surface(compileIndex(space.root), [publication])
  assert.deepEqual(actual, {
    'garden#bin/grow': { bin: ['./grow.mjs'] },
    garden: { value: ['Bed.water', 'plant'], type: ['Bed', 'Seed', 'Text'] },
    'garden/seeds.json': { asset: ['./seeds.json'] },
  })
  const classified = {
    ...actual,
    garden: { declare: ['plant'], execute: ['Bed.water'], type: ['Bed', 'Seed', 'Text'] },
  }
  assert.deepEqual(audit(classified, actual), [])
  assert.deepEqual(
    audit(
      {
        garden: {
          declare: ['plant', 'prune'],
          execute: ['plant'],
          other: ['Bed.water'],
          type: ['Bed', 'Seed'],
        },
        'garden#bin/grow': { bin: ['./old.mjs'] },
        'garden/tools': { declare: [] },
      },
      actual,
    ),
    [
      'entry points · garden/tools is listed but not published',
      'entry points · garden/seeds.json is not classified',
      'garden · other is not a class',
      'garden · Text is not classified',
      'garden · plant is listed twice',
      'garden · prune is listed but not published',
      'garden#bin/grow · ./old.mjs is listed but not published',
      'garden#bin/grow · ./grow.mjs is not classified',
    ],
  )
})
test('A published module missing from the index is an error', () => {
  using space = workspace({ 'src/index.ts': 'export function a(): void {}' })
  const index = compileIndex(space.root)
  assert.throws(
    () => surface(index, [{ name: 'garden', exports: { './lost': { types: './dist/lost.d.ts' } } }]),
    /garden\/lost is published but not in the function index/,
  )
})
