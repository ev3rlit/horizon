/** Reproduce a repeated seek at its two actual render phases, then keep the
 * target constant across two complete jitter periods. No performance samples. */
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { gunzipSync, brotliDecompressSync } from 'node:zlib'
import { PNG } from 'pngjs'
import { difference, region } from './colors.mjs'
import { withGpuPage } from '../../../packages/rendering/tools/gpu-page.ts'
import { jitterOffset, jitterPhases } from '../../../packages/rendering/src/scene/camera.ts'
import { requests, budget } from '../verify-measure.ts'
import { sha } from './decode.mjs'
import { save } from './archive.mjs'

const [source, dest, mode] = process.argv.slice(2)
const [width, height] = budget.size
const phases = jitterPhases(height, height)
const frames = requests('seek')
const repeated = frames.flatMap((frame, seq) => {
  const first = frames.indexOf(frame)
  return first === seq ? [] : [{ first, seq, frame }]
})
const target = repeated[0].frame
const extra = Array.from({ length: 2 * phases }, () => target)
const required = new Set(repeated.flatMap(({ seq, first }) => [seq, first]))
function baseline(api) {
  const run = '1-' + api + '-seek'
  const manifest = join(source, 'manifest.json')
  if (!existsSync(manifest)) return JSON.parse(gunzipSync(readFileSync(join(source, run + '.json.gz'))))
  const expected = JSON.parse(readFileSync(manifest)).runs.find((row) => row.run === run)
  const bytes = brotliDecompressSync(readFileSync(join(source, run + '.json.br')))
  assert.equal(sha(bytes), expected.sha256)
  return JSON.parse(bytes)
}
function picture(api, seq) {
  return join(dest, api + '-' + frames[seq] + '-' + seq + '.png')
}
function compare(evidence, captures) {
  const pairs = repeated.map(({ first, seq, frame }) => {
    const a = evidence[first],
      b = evidence[seq]
    assert.equal(a.pose, b.pose)
    assert.equal(a.tick, b.tick)
    return {
      first,
      seq,
      frame,
      phases: [a.phase, b.phase],
      diff: difference(captures.get(first), captures.get(seq), width),
    }
  })
  const constant = evidence.slice(frames.length)
  const samePhase = constant.slice(0, phases).map((a, k) => a.pixels === constant[k + phases].pixels)
  const control = [repeated[0].first, repeated[0].seq].map((seq) => {
    const item = evidence[seq]
    return {
      seq,
      matches: constant
        .filter((c) => c.phase === item.phase && c.pixels === item.pixels)
        .map((c) => c.seq),
    }
  })

  return {
    baselineMatches: evidence.filter((e) => e.baseline).length,
    pairs,
    samePhase,
    control,
    distinct: new Set(constant.map((c) => c.pixels)).size,
  }
}

function check(api) {
  const report = JSON.parse(readFileSync(join(dest, api + '.json')))
  const { evidence } = report
  const ref = baseline(api)
  assert.equal(report.plan, ref.data.plan)
  assert.equal(report.phases, phases)
  assert.equal(report.api, api)
  assert.deepEqual(
    evidence.map((row) => row.frame),
    frames.concat(extra),
  )
  const captures = new Map()
  for (const [i, r] of evidence.entries()) {
    assert.equal(r.seq, i)
    assert.equal(r.sample, 121 + i)
    assert.equal(r.phase, r.sample % phases)
    assert.deepEqual(r.offset, jitterOffset(r.sample, phases))
    assert.equal(r.tick, Math.floor((r.frame * 5) / 2))
    if (i < frames.length) {
      assert.equal(r.pose, sha(JSON.stringify(ref.data.rows[i].pose)))
      assert.equal(r.baseline, r.pixels === ref.data.rows[i].pixels)
    } else assert.equal(r.pose, evidence[repeated[0].first].pose)
    if (required.has(i)) {
      const image = PNG.sync.read(readFileSync(picture(api, i)))
      assert.equal(image.width, width)
      assert.equal(image.height, height)
      const rgb = region(image, 0, width, height)
      assert.equal(sha(rgb), r.pixels)
      captures.set(i, rgb)
    }
  }
  for (const [key, expected] of Object.entries(compare(evidence, captures)))
    assert.deepEqual(report[key], JSON.parse(JSON.stringify(expected)))
  console.log(api, 'repeat RGB verified', captures.size)
}
async function probe(api) {
  const ref = baseline(api)
  return withGpuPage(
    join(import.meta.dirname, 'work.ts'),
    async (page, { browser }) => {
      assert.equal('Chrome ' + browser.version(), budget.device.browser)
      await page.evaluate(() => {
        document.body.replaceChildren()
        document.body.style.cssText = 'margin:0;background:#222'
        const style = document.createElement('style')
        style.textContent = 'canvas{display:block}'
        document.head.appendChild(style)
      })
      const captures = new Map()
      await page.exposeFunction('calibrate', async (seq) => {
        if (required.has(seq) || seq >= frames.length) {
          const png = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width, height } })
          if (required.has(seq)) writeFileSync(picture(api, seq), png, { flag: 'wx' })
          const shot = PNG.sync.read(png)
          assert.equal(shot.width, width)
          assert.equal(shot.height, height)
          captures.set(seq, region(shot, 0, width, height))
        }
      })
      const result = await page.evaluate(
        ({ api, frames }) => globalThis.play(api, 'seek', frames, false),
        { api, frames: frames.concat(extra) },
      )
      assert.match(result.renderer, /Apple M1 Max/)
      assert.equal(result.plan, ref.data.plan)
      const evidence = result.rows.map((row, index) => {
        const sample = row.receipt.frame
        const image = captures.get(index)
        if (image) assert.equal(sha(image), row.pixels)
        return {
          seq: index,
          frame: row.clock.frame,
          sample,
          phase: sample % phases,
          offset: jitterOffset(sample, phases),
          tick: row.trace.tick,
          pose: sha(JSON.stringify(row.pose)),
          pixels: row.pixels,
          ...(index < frames.length ? { baseline: row.pixels === ref.data.rows[index].pixels } : {}),
        }
      })
      const report = {
        api,
        plan: result.plan,
        browser: browser.version(),
        renderer: result.renderer,
        display: { initial: result.initial, final: result.final, changes: result.changes },
        phases,
        target,
        ...compare(evidence, captures),
        evidence,
      }
      save(join(dest, api + '.json'), report)
      console.log(
        api,
        report.baselineMatches,
        report.samePhase,
        report.control,
        report.distinct,
        report.pairs.map((p) => [p.frame, p.diff.mean, p.diff.p99]),
      )
    },
    {
      gpu: 'profile',
      headless: false,
      viewport: { width: 2088, height: 720 },
      args: ['--enable-precise-memory-info', '--window-position=1024,-1250', '--window-size=2240,900'],
    },
  )
}
if (mode !== '--check') mkdirSync(dest)
for (const api of budget.apis) {
  if (mode === '--check') {
    check(api)
    continue
  }
  for (let attempt = 0; ; attempt++) {
    try {
      await probe(api)
      break
    } catch (e) {
      if (attempt >= 90 || !/GPU lock is held|headless browser is already/.test(e.message)) throw e
      await wait(2000)
    }
  }
}
