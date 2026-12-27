/** Higher-resolution 03 cut and red/blue occlusion controls, isolated from timing.
 * Re-read raw masked luminance samples and compare projection phases by RGB8 digest. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import { withGpuPage } from '../../../packages/rendering/tools/gpu-page.ts'
import { budget } from '../verify-measure.ts'
import { sha } from './decode.mjs'
import { save } from './archive.mjs'

const [dir, mode] = process.argv.slice(2)
const [width, height] = budget.size

function verify(data, repeat) {
  assert.equal(data.plan, repeat.plan)
  assert.equal(data.api, repeat.api)
  assert.deepEqual(data.size, budget.size)
  assert.deepEqual(
    data.cut.map((d) => d.actual.frame),
    [1080, 1081, 1082],
  )
  assert.deepEqual(
    data.reveal.map((d) => d.actual.frame),
    [1968, 1969, 1970],
  )
  const measure = ({ revealed, ...pair }) => {
    const { fresh, actual, n, p95, max } = pair
    const cut = actual.frame < 1968
    assert.equal(actual.frame, fresh.frame)
    assert.equal(fresh.tick, Math.floor((actual.frame * 5) / 2))
    assert.equal(actual.tick, fresh.tick)
    assert.equal(actual.cut, actual.frame === 1080)
    assert.equal(fresh.cut, !cut || actual.frame === 1080)
    assert.equal(fresh.sample % 8, actual.sample % 8)
    assert.equal(actual.sample % 8, (actual.frame + 121) % 8)
    assert(Number.isFinite(max) && Number.isFinite(p95) && p95 >= 0 && max >= p95)
    if (cut) {
      assert.equal(n, width * height)
      if (max === 0) assert.equal(pair.a, pair.b)
    } else {
      assert.equal(revealed.length, 3 * n)
      assert(n > 100 && n <= pair.covered)
      let previous = -1
      const errors = []
      for (let j = 0; j < revealed.length; j += 3) {
        const k = revealed[j]
        assert(
          Number.isSafeInteger(k) &&
            k > previous &&
            k < width * height &&
            k % width > (width * 132) / 232,
        )
        previous = k
        const delta = Math.abs(revealed[j + 1] - revealed[j + 2])
        assert(Number.isFinite(delta))
        errors.push(Math.fround(delta))
      }
      errors.sort((a, b) => a - b)
      assert.equal(errors[Math.ceil(0.95 * n) - 1], p95)
      assert.equal(errors[n - 1], max)
    }
    return { ...pair, within: p95 <= 0.02 && (actual.frame !== 1080 || max <= 0.002) }
  }
  const cut = data.cut.map(measure),
    reveal = data.reveal.map(measure)
  const constant = repeat.evidence.filter((r) => r.seq >= 100)
  assert.equal(constant.length, 16)
  for (const block of [data.defaultProjection, data.noJitter]) {
    assert.equal(block.length, 8)
    assert.deepEqual(
      block.map((row) => row.sample),
      [0, 1, 2, 3, 4, 5, 6, 7],
    )
    assert(block.every((row) => row.cut && row.frame === 2592 && row.tick === 6480))
  }
  const matches = data.defaultProjection.map(
    (r) => constant.filter((k) => k.phase === r.sample && k.pixels === r.pixels).length,
  )
  return {
    cut,
    reveal,
    within: cut.concat(reveal).every((d) => d.within),
    defaultProjection: new Set(data.defaultProjection.map((r) => r.pixels)).size,
    noJitter: new Set(data.noJitter.map((r) => r.pixels)).size,
    matches,
  }
}
for (const api of budget.apis) {
  const raw = join(dir, api + '-linear.json.br')
  const ref = JSON.parse(readFileSync(join(dir, api + '.json')))
  const out = join(dir, api + '-quality.json')
  if (mode !== '--check') {
    const result = await withGpuPage(
      join(import.meta.dirname, 'quality.entry.ts'),
      async (page, { browser }) => {
        assert.equal('Chrome ' + browser.version(), budget.device.browser)
        const data = await page.evaluate((api) => globalThis.examine(api), api)
        return { ...data, browser: browser.version() }
      },
      { gpu: 'profile', viewport: { width: 2088, height: 720 } },
    )
    writeFileSync(raw, brotliCompressSync(JSON.stringify(result)), { flag: 'wx' })
  }
  const bytes = readFileSync(raw)
  const data = JSON.parse(brotliDecompressSync(bytes))
  const findings = {
    api,
    browser: data.browser,
    plan: data.plan,
    sha256: sha(bytes),
    ...verify(data, ref),
  }
  if (mode === '--check') assert.deepEqual(findings, JSON.parse(readFileSync(out)))
  else save(out, findings)
  console.log(
    api,
    'cut',
    findings.cut.map((d) => d.max),
    'reveal',
    findings.reveal.map((d) => [d.n, d.p95, d.max]),
    'phases',
    findings.defaultProjection,
    findings.noJitter,
    findings.matches,
  )
  if (!findings.within) process.exitCode = 1
}
