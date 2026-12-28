import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apiDescribe } from '../src/api.js'
import { compileIndex } from '../src/compile.js'
import { publicPaths } from '../src/references.js'
import { workspace } from './fixture.js'

test('a type reached through another package still publishes its own methods and aliases', () => {
  using space = workspace({
    'src/index.ts': `
      import type { Module } from '../packages/shed/src/types.js'
      export type { RecordKey as Key } from '../packages/shed/src/types.js'
      export { Bucket } from '../packages/shed/src/types.js'
      export function register(module: Module): void {}
    `,
    'packages/shed/package.json': JSON.stringify({ name: 'shed', exports: './src/index.ts' }),
    'packages/shed/tsconfig.json': JSON.stringify({ include: ['src'] }),
    'packages/shed/src/index.ts': `export type { Context, RecordKey, Bucket } from './types.js'`,
    'packages/shed/src/types.ts': `
      export interface Module { run(context: Context): void }
      export interface RecordKey { id(): string }
      export class Bucket { empty() {} }
      export interface Context {
        /** Read the current storage generation. */
        generation(key: RecordKey): number
        afterSubmit(notify: () => void): void
      }
    `,
  })
  const index = compileIndex(space.root)
  const paths = publicPaths(index)
  assert.equal(paths.get('shed#Context.generation'), 'shed#Context.generation')
  assert.equal(paths.get('shed#Context.afterSubmit'), 'shed#Context.afterSubmit')
  assert.equal(paths.get('garden#Key.id'), 'garden#Key.id')
  assert.equal(paths.get('shed#RecordKey.id'), 'garden#Key.id')
  assert.equal(paths.get('shed#Bucket.empty@instance'), 'garden#Bucket.empty@instance')
  assert.equal(index.types.find((type) => type.name === 'Bucket')?.value, true)
  assert.ok(!paths.has('shed#Module.run'))
  const { items, missing } = apiDescribe(index, ['shed#Context', 'shed#Context.generation'])
  assert.deepEqual(missing, [])
  assert.ok(!('import' in items[0]))
  assert.equal(items[1].summary, 'Read the current storage generation.')
})
