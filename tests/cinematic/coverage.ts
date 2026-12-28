/** Recompute face counts from device color attachments independently of the page verifier. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { withGpuPage } from '../../packages/rendering/tools/gpu-page'
import { png } from '../../packages/cinematic-production/src/codecs.js'
import type { CoverageDriver } from './coverage.entry'

const root = resolve(import.meta.dirname, '../../docs/features/cinematic-engine/evidence/03-integrated')
type Raw = Awaited<ReturnType<CoverageDriver>>
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
// The independent reference is a screen partition, never the producer's array of face IDs.
const faults: Record<string, readonly number[]> = {
  'duplicate-gap': [1, 2, 1, 0],
  gap: [1, 1, 1, 0],
  duplicate: [1, 2, 1, 1],
}
const expected = [
  'parent',
  'duplicate-gap',
  'held-duplicate-gap',
  'gap',
  'held-gap',
  'duplicate',
  'held-duplicate',
  'held-cancel',
  'held-material',
  'inflight-game',
  'inflight-watch',
  'children',
  'reopened',
]
function verify(raw: Raw) {
  const { width, height } = raw
  assert.equal(width, 64)
  assert.equal(height, 16)
  assert.deepEqual(
    raw.images.map((i) => i.name),
    expected,
  )
  assert.deepEqual(
    raw.held.map((i) => [i.used, i.retiring]),
    [
      [768, 1],
      [768, 1],
      [384, 0],
    ],
  )
  assert.equal(raw.final.used, 0)
  assert.equal(raw.final.generation, 2)
  assert.equal(new Set(raw.retired).size, raw.retired.length)
  assert.ok(raw.denials.some((d) => d.step === 'previous generation' && d.code === 'cine.stale'))
  const sheet = Buffer.alloc(width * height * raw.images.length * 3)
  const readings = raw.images.map((image, index) => {
    const data = Buffer.from(image.rgba32, 'base64')
    assert.equal(sha(data), image.sha256)
    assert.equal(data.length, width * height * 16)
    const fault = faults[image.name]
    const revision = image.name === 'reopened' ? 3 : image.name === 'children' || fault ? 2 : 1
    assert.equal(image.present, !fault)
    assert.equal(image.submission, index + 1)
    assert.equal(image.generation, revision === 3 ? 2 : 1)
    const counts = [0, 0, 0, 0]
    let missing = 0,
      duplicate = 0
    for (let pixel = 0; pixel < width * height; pixel++) {
      const x = pixel % width,
        face = Math.floor(x / 16)
      const read = (k: number) => data.readFloatLE(16 * pixel + 4 * k)
      const hits = read(0) * 4
      const label = image.name + ' pixel ' + pixel
      assert.equal(hits, fault ? fault[face] : 1, label + ' overlap')
      assert.equal(read(1) * 8, (face + 1) * hits, label + ' face')
      assert.equal(read(2) * 8, revision * hits, label + ' revision')
      if (!hits) missing++
      if (hits > 1) duplicate++
      counts[face] += hits
      for (let i = 0; i < 3; i++)
        sheet[3 * (index * width * height + pixel) + i] = Math.round(Math.min(1, read(i)) * 255)
    }
    if (!fault) {
      assert.deepEqual(counts, [256, 256, 256, 256])
      if (revision === 1) assert.equal(image.sha256, raw.images[0].sha256)
    }
    const { rgba32: _, ...details } = image
    return { ...details, revision, counts, missing, duplicate }
  })
  return { readings, sheet: png(sheet, width, height * readings.length) }
}
const only = process.argv.find((s) => s.startsWith('--api='))?.slice(6)
if (only && only !== 'webgpu' && only !== 'webgl2') throw Error('Expected --api=webgpu or --api=webgl2')
for (const api of ['webgpu', 'webgl2'] as const) {
  if (only && api !== only) continue
  const raw = await withGpuPage(
    resolve(import.meta.dirname, 'coverage.entry.ts'),
    async (page, { browser }) => {
      const run = await page.evaluate(
        (api) => (window as typeof window & { coverage: CoverageDriver }).coverage(api),
        api,
      )
      return { ...run, browser: browser.version() }
    },
  )
  mkdirSync(root, { recursive: true })
  const path = resolve(root, api + '-coverage')
  const text = JSON.stringify(raw) + '\n'
  writeFileSync(path + '.raw.json', text)
  const { readings, sheet } = verify(raw)
  const { images: _, ...meta } = raw
  const report = { ...meta, readings, rawSha256: sha(Buffer.from(text)), sheetSha256: sha(sheet) }
  writeFileSync(path + '.png', sheet)
  writeFileSync(path + '.json', JSON.stringify(report, null, 2) + '\n')
  console.log(
    api,
    'coverage',
    readings.map((r) => [r.name, r.missing, r.duplicate]),
    raw.held.map((h) => h.used),
  )
}
