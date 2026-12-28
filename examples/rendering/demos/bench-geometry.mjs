// Run with node --import tsx. Keep other repository GPU tests out of the measurement.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withGpuLock } from '../../../packages/rendering/tools/gpu-guard.ts'

const out = process.env.DEMO_OUT ?? 'artifacts/demo-qa/geometry/comparison'
const height = process.argv[2] ?? '1080'
if (!process.env.GEOMETRY_BASE || !process.env.DEMO_BASE)
  throw Error('Set GEOMETRY_BASE and DEMO_BASE to the two built galleries.')
function run(name, script, args, settings = {}) {
  execFileSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], {
    stdio: 'inherit',
    env: {
      ...process.env,
      DEMO_OUT: join(out, name),
      VG_COMPARE: '1',
      VG_REVERSE: '0',
      VG_EXERCISE: '1',
      VIRTUAL_PATH: '',
      ...settings,
    },
  })
}
await withGpuLock(async () => {
  run('forward', 'verify-geometry.mjs', ['webgpu', height])
  run('reverse', 'verify-geometry.mjs', ['webgpu', height], { VG_REVERSE: '1', VG_EXERCISE: '0' })
  run('webgl2', 'verify-geometry.mjs', ['webgl2', height])
  run('images', 'compare-geometry.mjs', [height])
})
