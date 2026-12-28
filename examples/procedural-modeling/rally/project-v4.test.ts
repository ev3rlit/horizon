import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { readV4, saveV4 } from './project-v4'
import { base, edited } from './parts'
import { readProject } from './editing'
import { changeWing, buildV4 } from './car'
import { patchMap } from './pressings'
test('Round trip the exact new controls with independent revision and source checks', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rally-roundtrip-'))
  const rev = await saveV4(root, base)
  const a = await readV4(root)
  assert.equal(a.revision, rev)
  assert.throws(() => readProject(root))
  const next = await saveV4(root, edited, rev)
  await assert.rejects(saveV4(root, base, rev))
  await assert.rejects(
    saveV4(root, base, next, () => {
      throw Error('guard interrupted')
    }),
    /guard interrupted/,
  )
  const b = await readV4(root)
  assert.deepEqual(b.state, edited)
  assert.deepEqual(patchMap(a.kit), patchMap(b.kit))
  assert.notEqual(a.table.sourceDigest, b.table.sourceDigest)
  assert.equal(b.revision, next)
  const read = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      'import {readV4} from ' +
        JSON.stringify(new URL('./project-v4.ts', import.meta.url).href) +
        ';console.log((await readV4(process.argv[1])).table.assemblyDigest)',
      root,
    ],
    { encoding: 'utf8' },
  )
  assert.equal(read.trim(), b.table.assemblyDigest)
  const file = join(b.folder, 'bindings.json')
  writeFileSync(file, readFileSync(file, 'utf8') + ' ')
  await assert.rejects(readV4(root), /Revision mismatch/)
})
test('Incremental wing and whole evaluation match after a preview', () => {
  const original = buildV4(base),
    next = { ...base, flare: 12, revision: 1 }
  const draft = changeWing(original, next, true)
  const done = changeWing(draft, next, false)
  const fresh = buildV4(next)
  const changed = done.parts.filter((p, i) => p.mesh !== original.parts[i].mesh)
  assert.equal(changed.length, 3)
  for (const p of changed) assert.deepEqual(p.mesh, fresh.parts.find((r) => r.id === p.id)!.mesh)
})
