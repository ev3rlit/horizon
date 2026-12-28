// Production builds only. The persisted single-writer ledger counts attempts,
// including failed ones. A group owns one API, resolution and rotation.
import assert from 'node:assert/strict'
import {
  appendFileSync,
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { startBrowser, renderPage, output } from './test-browser.mjs'
import { describe } from './statistics.mjs'
import { trail } from './trail.mjs'

const [edition] = process.argv.slice(2)
const phases = ['initial', 'first', 'second']
assert.ok(phases.includes(edition), 'initial | first | second')
const build = resolve(process.env.WILDERNESS_BUILD ?? 'artifacts/demos')
const sha = (buffer) => createHash('sha256').update(buffer).digest('hex')
const html = readFileSync(join(build, 'rendering/meadow/index.html'), 'utf8')
const bundle = html.match(/src="[^"]*\/([^"/]+\.js)"/)[1]
const fingerprint = sha(readFileSync(join(build, 'assets', bundle)))
const order = ['ABCD', 'BCDA', 'CDAB']
const scene = { A: 1, B: 3, C: 6, D: 1 }
const schedule = order.flatMap((segments, r) =>
  ['webgpu', 'webgl2'].flatMap((api) =>
    [1080, 2160].map((height) => ({ api, height, trial: r + 1, segments })),
  ),
)
const warmup = 120,
  count = 600
const log = join(output, 'ledger.ndjson')
const ledger = () =>
  existsSync(log)
    ? readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((s) => JSON.parse(s))
    : []
const record = (state, data) =>
  appendFileSync(log, JSON.stringify({ state, at: new Date().toISOString(), ...data }) + '\n', {
    flush: true,
  })
const lock = join(output, 'measurement.lock')
const seal = openSync(lock, 'wx')
async function measure(browser, { api, height }, segment) {
  const view = scene[segment],
    reach = segment === 'D' ? 8 : 2
  const { page, startup, hardware, check, advance } = await renderPage(
    browser,
    api,
    height,
    '&reach=' + reach,
  )
  try {
    page.setDefaultTimeout(120000)
    assert.equal(hardware.reach, reach)
    assert.equal(hardware.bundle, bundle)
    assert.equal(hardware.trees, 101023)
    if (segment === 'B') await page.evaluate(trail, warmup)
    await page.evaluate((id) => {
      window.framesForTest.length = 0
      const receipts = (window.timingForTest = [])
      document.addEventListener('everlight:meadow-timing', ({ detail }) => receipts.push(detail))
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit' + id }))
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Digit' + id }))
    }, view)
    await page.waitForFunction((n) => window.framesForTest.length >= n, warmup + count + 1)
    await advance(24)
    await check()
    const { rows, receipts } = await page.evaluate(
      ({ warmup, count }) => {
        const frames = window.framesForTest.slice(warmup, warmup + count + 1)
        const accepted = frames.slice(0, count)
        const submissions = new Set(accepted.map((f) => f.submission))
        return {
          rows: accepted.map(({ cost, ...row }, i) => ({
            ...row,
            next: frames[i + 1].now,
            ms: +(frames[i + 1].now - row.now).toFixed(4),
            owner: cost?.submissions,
            gpu: cost?.gpu ?? null,
            missing: cost?.missing ?? null,
            passes: cost?.passes ?? {},
          })),
          receipts: window.timingForTest.filter((r) => submissions.has(r.frame)),
        }
      },
      { warmup, count },
    )
    const valid =
      rows.every((r, i) => {
        const unique = receipts.filter((q) => q.frame === r.submission)
        return (
          r.view === view &&
          r.frame === rows[0].frame + i &&
          r.submission === rows[0].submission + i &&
          r.owner?.length === 1 &&
          r.owner[0].submission === r.submission &&
          r.owner[0].view === 'range' &&
          r.renderSize.join() === hardware.size.join() &&
          r.wind &&
          !r.paused &&
          r.cpu >= 0 &&
          r.selectionMs >= 0 &&
          Number.isSafeInteger(r.triangles) &&
          r.triangles > 0 &&
          (edition === 'initial' ||
            (api === 'webgpu' && segment === 'D'
              ? r.tips?.submission === r.submission &&
                r.tips?.frame === r.frame &&
                r.triangles === r.directTriangles + r.tips.triangles
              : r.tips === null && r.triangles === r.directTriangles)) &&
          r.allocatedBytes > 0 &&
          r.uploadedBytes >= 0 &&
          r.ms > 0 &&
          r.gpu != null &&
          r.gpu >= 0 &&
          r.missing === null &&
          unique.length === 1 &&
          unique[0].gpu === r.gpu &&
          !unique[0].missing &&
          (api === 'webgpu'
            ? !!unique[0].originNs && unique[0].collectionMs >= 0
            : unique[0].elapsed?.nanoseconds / 1e6 === r.gpu)
        )
      }) &&
      rows.length === count &&
      receipts.length === count
    const totals = { ...describe(rows), max: Math.max(...rows.map((r) => r.ms)) }
    console.log(
      segment,
      view,
      valid ? 'ok' : 'invalid',
      receipts.length,
      totals.fps,
      totals.p95,
      totals.p99,
      totals.over25,
      totals.max,
      totals.gpuSamples,
      totals.gpuP95,
    )
    return { segment, view, warmup, startup, hardware, valid, totals, rows, receipts }
  } finally {
    await page.close()
  }
}
async function run() {
  const issued = ledger().filter((x) => x.state === 'reserved')
  const previous = ledger().filter((x) => x.state === 'complete')
  assert.equal(previous.length, issued.length, 'Do not retry interrupted groups')
  assert.ok(
    previous.every((x) => x.valid),
    'Cannot compare to incomplete batches',
  )
  const offset = phases.indexOf(edition) * schedule.length
  assert.ok(issued.length >= offset && issued.length < offset + schedule.length)
  const manifest = join(output, 'manifest-' + edition + '.json')
  const data = {
    edition,
    bundle,
    fingerprint,
    schedule,
    warmup,
    count,
    seed: 15807,
    wind: 1,
    view: 'range',
    clock: 'requestAnimationFrame ms',
    timers: 16,
  }
  if (existsSync(manifest)) assert.deepEqual(JSON.parse(readFileSync(manifest, 'utf8')), data)
  else writeFileSync(manifest, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
  for (let i = issued.length - offset; i < schedule.length; i++) {
    const spec = schedule[i],
      id = offset + i + 1
    const { api, height, trial, segments } = spec
    const key = [edition, api, height, trial].join('-')
    assert.ok(id <= 36)
    const facts = { id, key, edition, ...spec, bundle, fingerprint }
    record('reserved', facts)
    console.log(new Date().toISOString(), key)
    const results = []
    try {
      const browser = await startBrowser()
      try {
        for (const segment of segments) {
          const run = await measure(browser, spec, segment)
          const name = key + '-' + segment + '.json.gz'
          const bytes = gzipSync(
            JSON.stringify({
              facts: { ...facts, chrome: browser.version(), generation: key + '-' + segment },
              ...run,
            }),
            { level: 6 },
          )
          writeFileSync(join(output, name), bytes, { flag: 'wx' })
          results.push({ name, sha256: sha(bytes), valid: run.valid })
          record('segment', { id, key, ...results.at(-1) })
        }
      } finally {
        await browser.close()
      }
    } catch (e) {
      record('failed', { id, key, reason: String(e) })
      throw e
    }
    const valid = results.length === 4 && results.every((r) => r.valid)
    record('complete', { id, key, valid })
    assert.ok(valid, 'Incomplete measurement. Check raw receipts before proceeding.')
  }
}
try {
  await run()
} finally {
  closeSync(seal)
  unlinkSync(lock)
}
