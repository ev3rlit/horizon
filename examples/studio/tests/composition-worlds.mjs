import { readdir } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'

// Use a fresh process per work so a retained Three.js or Vite resource in
// one scene cannot alter the following scene's worker and GPU observations.
const files = (await readdir('examples/studio/works'))
  .filter((file) => /^\d\d-[a-z0-9-]+\.ts$/.test(file))
  .sort()
if (!files.length) throw new Error('합성 월드를 찾을 수 없습니다.')
for (const file of files) {
  const world = file.slice(0, -3)
  const result = spawnSync(process.execPath, ['examples/studio/tests/composition-studio.mjs'], {
    env: { ...process.env, WORLD: world },
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exitCode = 1
  console.log(result.status === 0 ? 'PASS' : 'FAIL', world)
}
