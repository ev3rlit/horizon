// Development evidence only. Never import this adapter from a bundle or an engine module.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as audit from '../../docs/features/procedural-material/catalog/audit.mjs'
import {
  readReference,
  lines,
  hash,
} from '../../docs/features/procedural-material/catalog/improvement/reference.mjs'

export const id = 'concrete_debris'
export { captures } from '../../docs/features/procedural-material/catalog/improvement/light.mjs'
export function referenceFixture(name = id) {
  const root = process.env.PH04 ?? '.worktrees/procedural-material-03/artifacts/catalog/04'
  const { evidence, set, alpha } = readReference(
    root,
    audit.rows.find((r) => r.asset_id === name),
  )
  const record = lines('source.jsonl').find((r) => r.id === name)
  for (const key of ['pins', 'revision', 'binding', 'extentM', 'colorKey'])
    assert.deepEqual(evidence[key], record[key], key)
  let bytes = 0
  for (const key of [evidence.colorKey, 'Rough', 'nor_gl', 'heightPng']) {
    const file = key === 'heightPng' ? 'height.png' : key + '.jpg'
    const raw = readFileSync(join(root, 'reference', name, file))
    assert.equal(hash(raw), record.pins[key][0], file)
    bytes += raw.byteLength
  }
  assert.ok(evidence.physical && set.normal && set.heightM && (!alpha || alpha.every((x) => x === 1)))
  assert.deepEqual([set.width, set.height], [128, 128])
  if (name === id) assert.deepEqual(set.extentM, [2, 2])
  return { set, commit: evidence.revision, bytes }
}
