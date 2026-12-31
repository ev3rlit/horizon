import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import test from 'node:test'
import zlib from 'node:zlib'
import { entryMetrics } from '../scripts/tree-shaking-build.mjs'

const contents = Buffer.from('export const score = 7')
const hash = createHash('sha256').update(contents).digest('hex')
const gzip9 = zlib.gzipSync(contents, { level: 9 }).length
const entry = { initial: true, imports: [], bytes: contents.length, hash: 'sha256:' + hash, gzip9 }
const evidence = { artifacts: [entry], assets: [], external: [] }

test('a build charges gzip 9 once, even when the deployment already measured the entry', (t) => {
  const compress = t.mock.method(zlib, 'gzipSync')
  try {
    syncBuiltinESMExports()
    const expected = { js: contents.length, gzip9, hash }
    assert.deepEqual(entryMetrics(contents), expected)
    assert.equal(compress.mock.callCount(), 1)
    assert.equal(compress.mock.calls[0].arguments[1].level, 9)
    assert.deepEqual(entryMetrics(contents, evidence), expected)
    assert.equal(compress.mock.callCount(), 1)
  } finally {
    compress.mock.restore()
    syncBuiltinESMExports()
  }
})

test('single-entry metrics reject stale bytes, extra outputs and incomplete evidence', () => {
  assert.throws(() => entryMetrics(Buffer.from('export const score = 8'), evidence))
  for (const change of [
    { bytes: contents.length + 1 },
    { initial: false },
    { imports: ['lazy.js'] },
    { gzip9: 0 },
    { gzip9: undefined },
  ]) {
    assert.throws(() => entryMetrics(contents, { ...evidence, artifacts: [{ ...entry, ...change }] }))
  }
  for (const change of [
    { artifacts: [] },
    { artifacts: [entry, entry] },
    { external: ['library'] },
    { assets: ['image.png'] },
  ]) {
    assert.throws(() => entryMetrics(contents, { ...evidence, ...change }))
  }
})
