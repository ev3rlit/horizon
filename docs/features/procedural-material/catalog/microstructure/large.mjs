// Repeat the same 2K inspection on both APIs using all installed variants.
// Static bakes are not an end-to-end editor latency measurement.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { batchSize, checkBatch, roster, summarizeLarge } from '../improvement/large-report.mjs'
import { hash, lines, read } from '../improvement/reference.mjs'
import { ids } from './prior.mjs'

export const batches = (root) =>
  Array.from({ length: 972 / batchSize }, (_, i) => read(join(root, 'large', i + '.json')))

export function auditLarge({ sheets, graphs, bytes, replay, chosen }) {
  const all = roster({ graphs, revision: bytes.catalogRevision, replay })
  const sources = new Set(ids)
  const rows = []
  const script = hash(readFileSync(new URL('../improvement/large-client.mjs', import.meta.url)))
  const prior = new Map(
    lines('large-observations.jsonl').flatMap((s) => s.jobs.map((j) => [j.input.name, j])),
  )
  assert.equal(prior.size, 972)
  const variants = [],
    additional = []
  const unchanged = [],
    diffs = []
  assert.equal(sheets.length * batchSize, all.length)
  const { browser, build, device, driver } = sheets[0]
  for (const [i, batch] of sheets.entries()) {
    checkBatch(batch, all.slice(i * batchSize, (i + 1) * batchSize), i, script)
    assert.deepEqual(
      [batch.browser, batch.build, batch.device, batch.driver],
      [browser, build, device, driver],
    )
    for (const [k, item] of batch.jobs.entries()) {
      const row = { ...item, cold: k === 0 }
      const { id, name } = item.input
      const old = prior.get(name)
      assert.ok(old)
      assert.deepEqual([item.span, item.glFirst], [old.span, old.glFirst], name)
      if (!chosen.has(id)) {
        assert.deepEqual([item.input.key, item.input.bundle], [old.input.key, old.input.bundle], name)
        unchanged.push(name)
        for (const [channel, info] of Object.entries(item.channels)) {
          if (info.sha.some((h, d) => h !== old.channels[channel].sha[d])) diffs.push([name, channel])
        }
      }
      if (!sources.has(id)) additional.push(row)
      else if (item.input.variant) variants.push(row)
      else assert.equal(name, id)
      rows.push(row)
    }
  }
  const poly = rows.filter((r) => sources.has(r.input.name))
  assert.deepEqual(new Set(poly.map((r) => r.input.name)), sources)
  assert.equal(poly.length, 878)
  assert.equal(unchanged.length, all.filter((r) => !chosen.has(r.id)).length)
  assert.equal(variants.length, 7)
  assert.equal(additional.length, 87)
  return {
    revision: bytes.catalogRevision,
    browser,
    build,
    device,
    driver,
    script,
    unchanged: unchanged.length,
    unchangedMapDifferences: diffs,
    all: summarizeLarge(rows),
    polyHaven: summarizeLarge(poly),
    affected: summarizeLarge(poly.filter((r) => chosen.has(r.input.id))),
    alternatives: summarizeLarge(variants),
    additional: summarizeLarge(additional),
  }
}
