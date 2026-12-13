// Fixed-time terrain regression. Both walks use the same 2.4 gate and
// 1440x600 raster as a 1920x800 balanced viewport. A separate rendering
// process seeks directly to the beginning, middle and last camera key.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { mkdir, readFile } from 'node:fs/promises'
import { parseWorld, fps, frameIndex } from 'astra-engine/core'

const root = process.env.OUT ?? 'artifacts/range-walk'
await mkdir(root, { recursive: true })
for (const id of ['06-skye', '07-wadi-rum']) {
  const file = join('worlds', id + '.json')
  const w = parseWorld(await readFile(file, 'utf8'))
  const end = frameIndex(w.camera.at(-1).at)
  if (end !== 34 * fps || w.render.resolution !== 0.75) throw Error('34초 균형 월드를 확인하세요.')
  for (const [dir, flags] of [
    [id, ['--mp4']],
    [id + '-seek', ['--stride=' + end / 2, '--end=' + (end + 1)]],
  ]) {
    const path = join(root, dir)
    const resume = process.argv.includes('--resume') && existsSync(join(path, 'job.json'))
    const args = ['scripts/sequence.mjs', file, path, '--width=1440', '--height=600', ...flags]
    if (resume) args.push('--resume')
    execFileSync(process.execPath, args, { stdio: 'inherit' })
  }
}
execFileSync(process.execPath, ['tests/range-film.mjs'], { stdio: 'inherit' })
