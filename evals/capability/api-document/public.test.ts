import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { difference, inventory, requireEntries } from './public.js'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'public-example-'))
  function write(file: string, value: string) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), value)
  }
  return {
    root,
    write,
    [Symbol.dispose]() {
      rmSync(root, { recursive: true, force: true })
    },
  }
}

test('E4: check the final bytes of help, source, guide links, generated API, CLI chunks and dependencies', () => {
  using trial = fixture()
  const { root, write } = trial
  for (const path of [
    'packages/cli/guides/commands.ko.md',
    'dist/core/api.json',
    'docs/guides/start.ko.md',
    'artifacts/cli/dist/chunk-A.mjs',
    'node_modules/yaml/dist/index.js',
    'packages/engine/src/public.ts',
  ]) {
    write(path, 'API-DOCUMENT-PRIVATE-CANARY')
    assert.throws(() => inventory(root, 'C'), /Private reference/)
    write(path, '[see](../../features/engine-skills/proposal.ko.md)')
    assert.throws(() => inventory(root, 'A'), /Private reference/)
    write(path, '/Users/example/private')
    assert.throws(() => inventory(root, 'A'), /Private reference/)
    write(path, 'Public')
  }
  write('packages/cli/guides/commands.ko.md', 'everlight find example water')
  assert.throws(() => inventory(root, 'A'), /New query/)
  assert.throws(() => inventory(root, 'B'), /New query/)
  assert.equal(Object.keys(inventory(root, 'C')).length, 6)
  write('evals/capability/judge.ts', 'data')
  assert.throws(() => inventory(root, 'C'), /Unexpected public/)
})

test('E4: symlinks, history and tool caches never belong to the public copy', () => {
  using trial = fixture()
  const { root, write } = trial
  for (const path of [
    '.git/config',
    '.agents/skills/README.md',
    'node_modules/.cache/answer.js',
    'packages/cli/src/api.ts',
    'docs/features/benchmark/contract.ko.md',
    'examples/deskwar/checks.ts',
  ]) {
    write(path, 'data')
    assert.throws(() => inventory(root, 'C'), /Unexpected public/)
    rmSync(join(root, path))
  }
  symlinkSync(import.meta.filename, join(root, 'package.json'))
  assert.throws(() => inventory(root, 'C'), /Not a regular input/)
})

test('E4: missing entry is a preparation failure even when its name survives in the catalog', () => {
  using trial = fixture()
  const { root, write } = trial
  const catalog = readFileSync(resolve(import.meta.dirname, '../../../examples/catalog.json'), 'utf8')
  write('examples/catalog.json', catalog)
  for (const group of JSON.parse(catalog).projects)
    for (const entry of group.entries)
      write(join(dirname(group.project), entry.file), 'export default true')
  assert.equal(requireEntries(root).size, 8)
  rmSync(join(root, 'examples/rendering/water/shore.scene.ts'))
  assert.throws(() => requireEntries(root), /shore.scene.ts/)
})

test('E4: only AB guide changes and BC CLI changes are allowed, all dependent files remain pinned', () => {
  const input = { 'examples/rendering/water/calm.scene.ts': '1', 'node_modules/zod/index.js': '2' }
  const guide = 'docs/guides/rendering/shore.ko.md'
  const binary = 'artifacts/cli/dist/everlight.mjs'
  const b = { ...input, [guide]: '3' }
  const c = { ...b, [binary]: '4' }
  assert.deepEqual(difference(input, b, 'AB'), [guide])
  assert.deepEqual(difference(b, c, 'BC'), [binary])
  assert.throws(() => difference(input, b, 'BC'), /Unexpected BC/)
  assert.throws(() => difference(b, c, 'AB'), /Unexpected AB/)
  for (const file of Object.keys(input))
    assert.throws(() => difference(input, { ...b, [file]: 'changed' }, 'AB'), /Unexpected AB/)
})
