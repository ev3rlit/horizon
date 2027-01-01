// Run from the repository root. Real hardware, with the normal exclusive GPU lock.
import { tsImport } from 'tsx/esm/api'
import { fileURLToPath } from 'node:url'
import { writeFileSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { cpus } from 'node:os'
const { withGpuPage } = await tsImport('../../packages/rendering/tools/gpu-page.ts', import.meta.url)
const { within } = await tsImport('../../packages/rendering/tools/gpu-guard.ts', import.meta.url)
const entry = fileURLToPath(new URL('./delta-gpu.entry.mjs', import.meta.url))
const inputs = [
  'tests/virtualized-field/delta.mjs',
  'tests/virtualized-field/delta-gpu.entry.mjs',
  'tests/virtualized-field/delta-gpu.mjs',
  'tests/virtualized-field/browser.entry.mjs',
  'packages/engine/src/field/tiles.ts',
  'packages/engine/src/observation/revisions.ts',
  'packages/rendering/src/representation/field.ts',
  'packages/rendering/src/representation/tile-medium.ts',
  'packages/rendering/src/representation/device-host.ts',
]
const report = {
  cpu: cpus()[0].model,
  at: new Date().toISOString(),
  inputs: Object.fromEntries(
    inputs.map((p) => [p, createHash('sha256').update(readFileSync(p)).digest('hex')]),
  ),
  devices: [],
}
for (const api of ['webgpu', 'webgl2']) {
  await withGpuPage(
    entry,
    async (page, { browser }) => {
      const result = await within('delta ' + api, 120000, () =>
        page.evaluate((api) => globalThis.deltaGPU(api), api),
      )
      console.log(
        api,
        result.adapter,
        result.samples.length,
        'max error',
        Math.max(...result.samples.map((s) => s.error.maximum)),
      )
      report.devices.push({ ...result, chrome: browser.version() })
    },
    { tsconfig: 'tsconfig.json', gpu: 'metal', viewport: { width: 1280, height: 720 } },
  )
}
writeFileSync(
  process.argv[2] ?? 'artifacts/virtualized-field/delta-gpu.json',
  JSON.stringify(report, null, 2) + '\n',
)
