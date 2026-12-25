import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compileIndex } from '../src/compile.js'
import { describe, find, list, overview } from '../src/query.js'
import { entry, withExports, workspace } from './fixture.js'

using space = workspace({
  'package.json': withExports({ '.': entry('index'), './soil': entry('soil/index') }),
  'src/soil/index.ts': `
    export type Moisture = { level: number }
    /** Raise moisture. Never exceeds the bed's capacity.
     * @param liters - Amount to pour */
    export function water(liters: number): Moisture { return { level: liters } }
    export function stack(limit: number): number { return limit }
    export const measureDepth = (soil: Moisture): number => soil.level`,
  'src/index.ts': `
    export * from './soil/index.js'
    /** Grow one plant when the bed is moist. */
    export function plant(name: string): string { return name }`,
  'packages/shed/package.json': JSON.stringify({ name: '@tools/shed', exports: './src/index.ts' }),
  'packages/shed/tsconfig.json': JSON.stringify({ include: ['src'] }),
  'packages/shed/src/index.ts': 'export function water(can: string): string { return can }',
})
const index = compileIndex(space.root)
const all = { limit: 10, offset: 0 }
const ids = (query: string, options = {}) =>
  find(index, { query, ...all, ...options })?.items.map((item) => item.id)

test('The overview lists modules and a module lists its names', () => {
  assert.deepEqual(overview(index), [
    { module: 'garden', functions: 4 },
    { module: 'garden/soil', functions: 3 },
    { module: '@tools/shed', functions: 1 },
  ])
  assert.deepEqual(list(index, 'soil'), {
    module: 'garden/soil',
    names: ['measureDepth', 'stack', 'water'],
  })
  assert.equal(list(index, 'nowhere'), undefined)
})

test('Search covers names, descriptions, parameters and word forms', () => {
  assert.deepEqual(ids('water'), ['garden/soil#water', '@tools/shed#water'])
  assert.deepEqual(ids('stacking'), ['garden/soil#stack'])
  assert.deepEqual(ids('depth'), ['garden/soil#measureDepth'])
  assert.deepEqual(ids('capacity'), ['garden/soil#water'])
  assert.deepEqual(ids('liters'), ['garden/soil#water'])
  assert.deepEqual(ids('crossBelow|plant\\('), ['garden#plant'])
  assert.deepEqual(ids('nothing'), [])
  assert.equal(find(index, { query: 'water', ...all })!.items[0].summary, 'Raise moisture.')
})

test('Filters and pages narrow a search', () => {
  assert.deepEqual(ids('water', { module: 'garden' }), ['garden#water'], 'Importable from that module')
  assert.deepEqual(ids('', { returns: 'Moisture' }), ['garden/soil#water'])
  assert.deepEqual(ids('', { accepts: 'Moisture' }), ['garden/soil#measureDepth'])
  assert.deepEqual(ids('', { returns: 'Moist' }), [])
  const page = find(index, { query: 'water', limit: 1, offset: 1 })!
  assert.deepEqual([page.total, page.offset, page.items[0].id], [2, 1, '@tools/shed#water'])
  assert.equal(find(index, { query: 'water', module: 'nowhere', ...all }), undefined)
})

test('A description returns every function with that name and the types it mentions', () => {
  const both = describe(index, ['water'])
  assert.deepEqual(
    both.functions.map((item) => item.id),
    ['@tools/shed#water', 'garden/soil#water'],
  )
  const one = describe(index, ['soil#water', 'missing', 'garden#water'])
  assert.deepEqual(one.missing, ['missing'])
  assert.equal(one.functions.length, 1, 'An alias is the same function')
  assert.deepEqual(one.functions[0].parameters, { liters: 'Amount to pour' })
  assert.deepEqual(one.types, [{ text: 'type Moisture = { level: number }' }])
})
