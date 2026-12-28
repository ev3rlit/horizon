import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import sources from './sources.json' with { type: 'json' }
test('all local scan files match the pinned distribution bytes', () => {
  assert.equal(sources.length, 34)
  assert.equal(new Set(sources.map((a) => a.file)).size, sources.length)
  for (const asset of sources) {
    const data = readFileSync(new URL(asset.file, import.meta.url))
    assert.equal(data.byteLength, asset.bytes, asset.file)
    assert.equal(createHash('sha256').update(data).digest('hex'), asset.sha256, asset.file)
  }
})
