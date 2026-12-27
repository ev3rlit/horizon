import test from 'node:test'
import { withGpuPage } from '../../packages/rendering/tests/gpu/harness'
import type { calibrate } from './calibration.js'
test('P1, P2-A/B, P3-B · optical focus, projected masks, safe shake and world-origin changes on both graphics APIs', async (t) => {
  await withGpuPage(
    {
      contents: "import {calibrate} from './calibration';Object.assign(globalThis,{calibrate})",
      resolveDir: import.meta.dirname,
    },
    async (page) => {
      for (const api of ['webgpu', 'webgl2'] as const) {
        const result = await page.evaluate(
          (backend) =>
            (globalThis as typeof globalThis & { calibrate: typeof calibrate }).calibrate(backend),
          api,
        )
        t.diagnostic(JSON.stringify(result))
      }
    },
  )
})
