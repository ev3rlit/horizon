import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { writeFileSync } from 'node:fs'
import { withGpuPage } from '../../packages/rendering/tools/gpu-page'
import type { playback } from './playback.entry'
const dir = resolve(import.meta.dirname, '../../docs/features/cinematic-engine/evidence/03-integrated')
for (const api of ['webgpu', 'webgl2'] as const) {
  const data = await withGpuPage(
    resolve(import.meta.dirname, 'playback.entry.ts'),
    async (page, { browser }) => {
      const r = await page.evaluate(
        (api) => (window as unknown as { playback: typeof playback }).playback(api),
        api,
      )
      return { ...r, browser: browser.version() }
    },
  )
  writeFileSync(resolve(dir, api + '-playback.json'), JSON.stringify(data, null, 2) + '\n')
  console.log(
    api,
    data.probes,
    data.windows.map((w) => w.frames[24].dispatch),
  )
  assert.equal(data.probes.length, 3)
  for (const p of data.probes) assert(p.exposed > 100 && p.p95 <= 0.02, JSON.stringify(p))
  let serial = -1
  for (const { start, frames } of data.windows) {
    assert.equal(frames.length, 25)
    assert(new Set(frames.map((r) => r.hash)).size > 1)
    for (const [i, r] of frames.entries()) {
      assert.equal(r.frame, start + i)
      assert.equal(r.cut, i === 0 || r.frame === 1080)
      assert(r.submission > serial)
      serial = r.submission
    }
    assert(Math.abs(frames[24].dispatch - 1000) < 1000 / 24)
  }
}
