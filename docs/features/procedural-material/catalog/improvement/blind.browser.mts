// This synthetic browser test has no access to the approved roster or real
// packets. Test results are interaction checks. No evaluation vote is retained.
import { chromium } from 'playwright'
import { withGpuLock } from '../../../../../packages/rendering/tools/gpu-guard'
import { reviewPage } from './blind.mjs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
await withGpuLock(async () => {
  const root = mkdtempSync(join(tmpdir(), 'material-check-'))
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const asset = (id: string) => {
      const still = id + '.png',
        motion = id + '.webm'
      const ff = (...params: string[]) =>
        execFileSync(
          'ffmpeg',
          ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=112x96:rate=24:duration=0.8', ...params],
          { cwd: root },
        )
      ff('-frames:v', '1', still)
      ff('-c:v', 'libvpx', '-an', motion)
      return { webgpuStill: still, webgpuMotion: motion, webgl2Still: still, webgl2Motion: motion }
    }
    const left = asset('l'),
      right = asset('r')
    const packet = {
      reviewer: 'fixture-only',
      trials: [
        { id: 'test-1', left, right },
        { id: 'test-2', left: right, right: left },
      ],
    }
    const file = join(root, 'exercise.html')
    writeFileSync(file, reviewPage(packet))
    const errors: string[] = []
    const launch = async () => {
      const page = await browser.newPage()
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('request', (r) => {
        if (!r.url().startsWith('file:') && !r.url().startsWith('blob:')) errors.push(r.url())
      })
      page.setDefaultTimeout(6000)
      await page.goto(pathToFileURL(file).href)
      return page
    }
    const page = await launch()
    const vote = page.locator('[data-choice="equal"]')
    for (let i = 0; i < 4; i++) {
      assert.equal(await vote.isEnabled(), false)
      if (i % 2) await page.click('#again')
      await page.locator('#tabs [data-seen="true"]').nth(i).waitFor()
      if (i < 3) await page.click('#more')
    }
    assert.equal(await vote.isEnabled(), true)
    await vote.click()
    assert.equal(await vote.isEnabled(), false)
    const download = page.waitForEvent('download')
    await page.click('#save')
    const saved = await (await download).path()
    const received = readFileSync(saved, 'utf8')
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s))
    assert.equal(received.length, 1)
    assert.equal(received[0].seen.length, 4)
    assert.equal(received[0].id, 'test-1')
    const resumed = await launch()
    await resumed.locator('#resume').setInputFiles(saved)
    await resumed.getByText('2 / 2', { exact: true }).waitFor()
    assert.ok(await resumed.locator('[data-choice="equal"]').isDisabled())
    const mismatch = await launch()
    await mismatch.locator('#resume').setInputFiles({
      name: 'mismatch.jsonl',
      mimeType: 'application/x-ndjson',
      buffer: Buffer.from(JSON.stringify({ ...received[0], reviewer: 'unrelated' })),
    })
    await mismatch.getByText('이 평가에 해당하는 응답 파일을 선택하세요.').waitFor()
    assert.ok(await mismatch.locator('#save').isDisabled())
    assert.deepEqual(errors, [])
    const report = {
      browser: browser.version(),
      kind: 'synthetic',
      stillPairs: 2,
      motionPairs: 2,
      lockedUntilComplete: true,
      resume: true,
      rejectDifferentPanel: true,
      networkReads: 0,
      humanVotes: 0,
    }
    writeFileSync(new URL('blind-browser.json', import.meta.url), JSON.stringify(report, null, 2) + '\n')
    console.log(report)
  } finally {
    await browser.close()
    rmSync(root, { recursive: true, force: true })
  }
})
