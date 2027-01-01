import { withGpuPage } from '../../../packages/rendering/tools/gpu-page.ts'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export async function withLavaPage(run) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await withGpuPage('scripts/composable-learning/lava/device.mjs', run, {
        tsconfig: 'tsconfig.json',
      })
    } catch (error) {
      if (attempt >= 360 || !error.message.startsWith('GPU lock is held by')) throw error
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }
}

export async function runGpu(doc, seeds, pair) {
  return withLavaPage((page) => page.evaluate((data) => globalThis.bakeLava(data), { doc, seeds, pair }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const doc = JSON.parse(
    readFileSync(
      new URL(
        '../../../docs/features/composable-learning/texture-analysis/lava-rock/material.json',
        import.meta.url,
      ),
    ),
  )
  const seeds = process.argv.slice(2).map(Number)
  console.log(JSON.stringify(await runGpu(doc, seeds.length ? seeds : [29], true), null, 2))
}
