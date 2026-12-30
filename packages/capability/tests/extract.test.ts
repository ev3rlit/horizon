import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compileIndex, IndexError } from '../src/compile.js'
import type { ApiIndex } from '../src/schema.js'
import { entry, withExports, workspace } from './fixture.js'

const texts = (index: ApiIndex) =>
  Object.fromEntries(index.functions.map((item) => [item.id, item.signatures.map((one) => one.text)]))
const failure = (root: string) => {
  try {
    compileIndex(root)
  } catch (error) {
    assert.ok(error instanceof IndexError, String(error))
    return error.diagnostics.map(({ code, subject }) => [code, subject])
  }
  assert.fail('The index compiled')
}

test('A leading or trailing @module tag describes the entry without documenting its first function', () => {
  using space = workspace({
    'src/index.ts': '/** Grow a garden. @module */\nexport function seed() {}',
  })
  const index = compileIndex(space.root)
  assert.equal(index.modules[0].summary, 'Grow a garden.')
  assert.equal(index.functions[0].summary, undefined)
  space.write({ 'src/index.ts': '/** @module Grow a garden. */\nexport function seed() {}' })
  const leading = compileIndex(space.root)
  assert.equal(leading.modules[0].summary, 'Grow a garden.')
  assert.equal(leading.functions[0].summary, undefined)
  space.write({ 'src/index.ts': '/** Inspect the @module tag. */\nexport function seed() {}' })
  assert.equal(compileIndex(space.root).modules[0].summary, undefined)
})

test('Signatures keep what the author wrote', () => {
  using space = workspace({
    'src/index.ts': `
      export type Amount = number | { ref: string }
      export type Branded = number & { readonly tag: 'Seconds' }
      export type Tree = { value: number; children: Tree[] }
      export function plain(amount: Amount): number { return Number(amount) }
      export const arrow = (value: number, label?: string): string => label + String(value)
      export function defaults(speed: number = 2 * 3, curve: 'hold' | 'pulse' = 'hold'): number { return speed }
      export function rest(...parts: readonly string[]): string { return parts.join() }
      export function generic<const T extends object, K extends keyof T = keyof T>(item: T, key: K): T[K] { return item[key] }
      export function overload(id: string): string
      export function overload(id: number, unit: string): number
      export function overload(id: string | number): string | number { return id }
      export function inferred(value: number) { return { value } }
      export function branded(value: number): Branded { return value as Branded }
      export function recursive(tree: Tree): Tree { return tree }
      export function destructured({ a, b }: { a: number; b: number }): number { return a + b }
      export class Bed { constructor(readonly width: number) {} water(): void {} }
      function internal() {}
      export const constant = 3
      export { internal as published }
    `,
  })
  const index = compileIndex(space.root)
  assert.deepEqual(texts(index), {
    'garden#Bed': ['new Bed(width: number): Bed'],
    'garden#arrow': ['arrow(value: number, label?: string): string'],
    'garden#branded': ['branded(value: number): Branded'],
    'garden#defaults': ["defaults(speed: number = 2 * 3, curve: 'hold' | 'pulse' = 'hold'): number"],
    'garden#destructured': ['destructured({ a, b }: { a: number; b: number }): number'],
    'garden#generic': [
      'generic<const T extends object, K extends keyof T = keyof T>(item: T, key: K): T[K]',
    ],
    'garden#inferred': ['inferred(value: number): { value: number; }'],
    'garden#overload': ['overload(id: string): string', 'overload(id: number, unit: string): number'],
    'garden#plain': ['plain(amount: Amount): number'],
    'garden#published': ['published(): void'],
    'garden#recursive': ['recursive(tree: Tree): Tree'],
    'garden#rest': ['rest(...parts: readonly string[]): string'],
  })
  const of = (name: string) => index.functions.find((item) => item.name === name)!
  assert.equal(of('inferred').signatures[0].inferred, true)
  assert.equal(of('plain').signatures[0].inferred, undefined)
  assert.deepEqual(of('defaults').signatures[0].parameters[0], {
    name: 'speed',
    type: 'number',
    optional: true,
    default: '2 * 3',
  })
  assert.deepEqual(of('plain').types, ['src/index.ts#Amount'])
  assert.deepEqual(
    index.types.map((type) => type.text),
    [
      'type Amount = number | { ref: string }',
      'class Bed',
      "type Branded = number & { readonly tag: 'Seconds' }",
      'type Tree = { value: number; children: Tree[] }',
    ],
  )
  assert.ok(index.modules[0].values.includes('Bed.water'))
})

test('Instantiated fixed tuple rests publish every labelled parameter and ordinary rests keep their array', () => {
  using space = workspace({
    'src/index.ts': `
      type Argument<T> = T | { read: T }
      type Args<A extends unknown[]> = { [K in keyof A]: Argument<A[K]> }
      type Builder<A extends unknown[], R> = (...args: Args<A>) => R
      declare function define<A extends unknown[], R>(run: (...args: A) => R): Builder<A, R>
      export const vec = define((x: number, y: number, z: number) => [x, y, z])
      export const empty = define(() => 0)
      type Named<A extends unknown[]> = (tag: string, ...values: A) => string
      export declare const mixed: Named<[size: number, title?: string]>
      export declare const variadic: Named<[first: string, ...more: number[]]>
      export declare const repeated: Named<number[]>
      export function explicit(...parts: [kind: string, count: number]) {}
    `,
  })
  const index = compileIndex(space.root)
  assert.deepEqual(texts(index), {
    'garden#empty': ['empty(): number'],
    'garden#explicit': ['explicit(...parts: [kind: string, count: number]): void'],
    'garden#mixed': ['mixed(tag: string, size: number, title?: string): string'],
    'garden#repeated': ['repeated(tag: string, ...values: number[]): string'],
    'garden#variadic': ['variadic(tag: string, ...values: [first: string, ...more: number[]]): string'],
    'garden#vec': ['vec(x: Argument<number>, y: Argument<number>, z: Argument<number>): number[]'],
  })
  const mixed = index.functions.find(({ name }) => name === 'mixed')!
  assert.deepEqual(mixed.signatures[0].parameters.at(-1), {
    name: 'title',
    type: 'string',
    optional: true,
  })
})

test('A type written across lines keeps its members apart', () => {
  using space = workspace({
    'src/index.ts': `export type Plot = {
      width: number // metres
      /** Rows of beds. */
      beds?: {
        id: string
        depth: number
      }[]
    }
    export function dig(plot: Plot): void {}`,
  })
  assert.equal(
    compileIndex(space.root).types[0].text,
    'type Plot = { width: number; beds?: { id: string; depth: number }[] }',
  )
})

test('One declaration has one id and every other public path is an alias', () => {
  using space = workspace({
    'package.json': withExports({
      '.': entry('index'),
      './time': entry('time/index'),
      './rows': entry('rows'),
    }),
    'src/time/index.ts': `export * from './units.js'`,
    'src/time/units.ts': `export function seconds(value: number): number { return value }`,
    'src/rows.ts': `export function where(test: string): string { return test }`,
    'src/index.ts': `
      import { seconds } from './time/index.js'
      import * as r from './rows.js'
      export * from './time/index.js'
      export { seconds as sec } from './time/index.js'
      export * as rows from './rows.js'
      export const clock = { seconds, minutes: (value: number): number => value * 60, filter: r.where }
      export type { Hidden } from './hidden.js'
    `,
    'src/hidden.ts': `export type Hidden = string\nexport function secret(): void {}`,
  })
  const index = compileIndex(space.root)
  assert.deepEqual(
    Object.fromEntries(index.functions.map(({ id, aliases }) => [id, aliases.toSorted()])),
    {
      'garden#clock.filter': [],
      'garden#clock.minutes': [],
      'garden/rows#where': ['garden#rows.where'],
      'garden/time#seconds': ['garden#clock.seconds', 'garden#sec', 'garden#seconds'],
    },
  )
})

test('Descriptions come from the doc comment beside the function', () => {
  using space = workspace({
    'src/index.ts': `
      /** Water a bed. Dry soil takes longer.
       * @param liters - Amount to pour
       * @returns Soil moisture
       * @deprecated Use soak */
      export function water(liters: number): number { return liters }
      export function silent(): void {}`,
  })
  const [silent, water] = compileIndex(space.root).functions
  assert.equal(silent.summary, undefined)
  assert.equal(water.summary, 'Water a bed. Dry soil takes longer.')
  assert.equal(water.returns, 'Soil moisture')
  assert.equal(water.deprecated, 'Use soak')
  assert.equal(water.signatures[0].parameters[0].description, 'Amount to pour')
})

test('Examples are resolved calls, not matching names', () => {
  using space = workspace({
    'tsconfig.json': JSON.stringify({
      compilerOptions: { target: 'ES2023', module: 'NodeNext', strict: true, types: [], noEmit: true },
      include: ['src', 'tests', 'evals'],
    }),
    'src/index.ts': `
      export function plant(name: string): string { return name }
      export function bed(...plants: string[]): string { return plants.join() }
      export function unused(): void {}`,
    'src/other.ts': `export function plant(size: number): number { return size }`,
    'tests/a.test.ts': `
      import { bed, plant as grow } from '../src/index.js'
      import { plant } from '../src/other.js'
      bed(grow('fern'), grow('moss'))
      plant(3)`,
    'tests/b.test.ts': `
      import * as garden from '../src/index.js'
      const plant = (n: number) => n
      plant(4)
      garden.plant('oak')`,
    'evals/answers.ts': `import { unused } from '../src/index.js'\nunused()`,
  })
  const by = Object.fromEntries(
    compileIndex(space.root).functions.map((item) => [item.name, item.examples]),
  )
  assert.deepEqual(by.plant, [
    { code: "bed(grow('fern'), grow('moss'))", file: 'tests/a.test.ts', line: 4 },
    { code: "garden.plant('oak')", file: 'tests/b.test.ts', line: 5 },
  ])
  assert.deepEqual(by.unused, [])
})

test('Inline examples follow shorthand and renamed object exports to the same function', () => {
  using space = workspace({
    'tsconfig.json': JSON.stringify({
      compilerOptions: { target: 'ES2023', module: 'NodeNext', types: [], noEmit: true },
      include: ['src', 'examples'],
    }),
    'src/bed.ts': 'export function plant(count: number) { return count }',
    'src/index.ts': "import { plant } from './bed.js'\nexport const bed = { plant, sow: plant }",
    'examples/seed.ts': `
      import { bed } from '../src/index.js'
      import { other } from './other.js'
      bed.plant(2)
      bed.sow(3)
      other.plant(99)`,
    'examples/other.ts': 'export const other = { plant(count: number) { return count } }',
  })
  const [fn] = compileIndex(space.root).functions
  assert.deepEqual(fn.examples.map((e) => e.code).sort(), ['bed.plant(2)', 'bed.sow(3)'])
})

test('A source change alone updates the index', () => {
  const base = `export type Unit = string
    export function first(unit: Unit): string { return unit }`
  using space = workspace({ 'src/index.ts': base })
  const before = compileIndex(space.root)
  assert.deepEqual(compileIndex(space.root), before, 'The same sources give the same index')
  const change = (text: string) => {
    space.write({ 'src/index.ts': text })
    return compileIndex(space.root)
  }
  const added = change(base + '\nexport function second(): void {}')
  assert.deepEqual(Object.keys(texts(added)), ['garden#first', 'garden#second'])
  assert.notEqual(added.hash, before.hash)
  assert.deepEqual(change(base), before, 'Removing it restores the previous index')
  assert.deepEqual(
    texts(change(base.replace('(unit: Unit): string', '(unit: Unit, n: number): number'))),
    {
      'garden#first': ['first(unit: Unit, n: number): number'],
    },
  )
  assert.equal(
    change(base.replace('Unit = string', "Unit = 'm' | 'cm'")).types[0].text,
    "type Unit = 'm' | 'cm'",
  )
  assert.equal(
    change(`/** Now described. */\n` + base.split('\n').reverse().join('\n')).functions.length,
    1,
  )

  // An internal move keeps the public id.
  space.write({
    'src/index.ts': `export * from './inner/deep.js'`,
    'src/inner/deep.ts': base,
  })
  const moved = compileIndex(space.root)
  assert.deepEqual(texts(moved), texts(before))
  assert.equal(moved.functions[0].source.file, 'src/inner/deep.ts')

  // A new package is found without naming it anywhere.
  space.write({
    'packages/shed/package.json': JSON.stringify({ name: 'shed', exports: { '.': './src/index.ts' } }),
    'packages/shed/tsconfig.json': JSON.stringify({ include: ['src'] }),
    'packages/shed/src/index.ts': 'export function open(): void {}',
    'packages/internal/package.json': JSON.stringify({ name: 'internal' }),
    'packages/internal/src/index.ts': 'export function hidden(): void {}',
  })
  const extended = compileIndex(space.root)
  assert.deepEqual(
    extended.packages.map(({ name }) => name),
    ['garden', 'shed'],
  )
  assert.deepEqual(Object.keys(texts(extended)), ['garden#first', 'shed#open'])
})

test('What cannot be read is reported instead of guessed', () => {
  using missing = workspace({ 'src/other.ts': 'export {}' })
  assert.deepEqual(failure(missing.root), [['entry', 'garden']])

  using dangling = workspace({ 'src/index.ts': `export { gone } from './nowhere.js'` })
  assert.deepEqual(failure(dangling.root), [['symbol', 'garden#gone']])

  using uninstalled = workspace({
    'src/index.ts': `import { tool } from 'shed'
      export * as shed from 'shed/tools'
      export { tool }
      export { plant } from './plant.js'
      export function own(): void {}`,
    'src/plant.ts': `export { grow as plant } from 'shed'`,
  })
  const partial = compileIndex(uninstalled.root)
  assert.deepEqual(Object.keys(texts(partial)), ['garden#own'])
  assert.deepEqual(
    partial.diagnostics.map(({ severity, subject }) => [severity, subject]),
    [
      ['warning', 'garden#plant'],
      ['warning', 'garden#shed'],
      ['warning', 'garden#tool'],
    ],
  )

  using empty = workspace({ 'package.json': JSON.stringify({ name: 'garden' }) })
  assert.deepEqual(failure(empty.root), [['config', '.']])

  using outside = workspace({
    'src/index.ts': 'export function a(): void {}',
    'tsconfig.json': JSON.stringify({ include: ['elsewhere'] }),
  })
  assert.throws(() => compileIndex(outside.root), /tsconfig/)
})
