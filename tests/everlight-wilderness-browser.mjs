// An opt-in smoke test of the published CLI against the local graphics build.
// Both APIs must agree on the camera's CPU selection. No pixel or FPS assertions.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { renderPage, startBrowser } from '../examples/rendering/meadow/test-browser.mjs'

const variants = ['default', 'forest', 'leaves', 'extreme']
const ids = variants.map((v) => 'vast-wilderness@' + v).join(',')
const result = JSON.parse(
  execFileSync(
    process.execPath,
    ['--import', 'tsx', 'packages/cli/src/main.ts', 'describe', 'example', ids, '--json', '--read-only'],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
  ),
)
assert.ok(result.ok)
assert.deepEqual(result.value.missing ?? [], [])
assert.deepEqual(
  result.value.items.map((item) => item.variant),
  variants,
)
const reference = new Map()
for (const { variant, checks } of result.value.items) {
  // Every camera has a WGSL recording. Compare the backend-independent selection only.
  const check = checks.find((c) => c.profile === 'wgsl-4k' && c.scope === 'recording')
  assert.equal(check?.status, 'matched', 'Rebuild the index with --checks before comparing ' + variant)
  const fact = (id) => check.observed.facts.find((f) => f.id === id).value
  reference.set(variant, { ...fact('input'), trees: fact('trees'), ...fact('frame-0') })
}

const browser = await startBrowser()
try {
  for (const api of ['webgpu', 'webgl2']) {
    for (const [height, shots] of [
      [1080, ['default', 'forest', 'leaves']],
      [2160, ['extreme']],
    ]) {
      const first = reference.get(shots[0])
      const { page, hardware, check, advance } = await renderPage(
        browser,
        api,
        height,
        '&profile=1&sun=1&wind=1&reach=' + first.reach,
        'meadow/?view=' + first.view,
      )
      for (const variant of shots) {
        const want = reference.get(variant)
        if (variant !== shots[0]) await page.keyboard.press(String(want.view))
        await page.waitForFunction((view) => document.body.dataset.view === String(view), want.view)
        await advance(2)
        const status = await page.evaluate(() => ({ ...document.body.dataset }))
        assert.equal(hardware.trees, want.trees)
        assert.equal(hardware.reach, want.reach)
        assert.equal(+status.instances, want.candidates)
        assert.equal(+status.visibleLeaves, want.visibleLeaves)
        await check()
        console.log(api, height, variant, hardware.trees, status.instances, status.visibleLeaves)
      }
      await page.close()
    }
  }
} finally {
  await browser.close()
}
