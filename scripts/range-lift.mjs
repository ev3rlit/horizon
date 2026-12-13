// Extend the verified walks using only the new frames. Do not encode
// the first 34 s twice or reset the clock when switching documents.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { fps } from 'astra-engine/core'
import { fingerprint, sha } from './sequence/store.mjs'
const root = process.env.OUT ?? 'artifacts/range-walk'
const run = (...args) => execFileSync(process.execPath, args, { stdio: 'inherit' })
const json = async (file) => JSON.parse(await readFile(join(root, file), 'utf8'))
const engine = await fingerprint()
const report = await json('results.json')
run('scripts/range-shots.mjs')
for (const { id, world, extension } of await json('shots.json')) {
  const prior = report.results.find((row) => row.id === id)?.movie
  assert.equal(prior?.world, world, 'Render the original walks first.')
  assert.equal(prior.engine, engine, 'Re-render the walks with this engine.')
  assert.equal(prior.count, 34 * fps)
  const file = 'docs/shots/' + id + '-lift.json'
  assert.equal(extension, sha(await readFile(file)))
  for (const [dir, flags] of [
    [id + '-lift', ['--mp4']],
    [id + '-check', ['--stride=' + 13 * fps, '--end=' + (60 * fps + 1)]],
  ]) {
    const path = join(root, dir)
    const resume = process.argv.includes('--resume') && existsSync(join(path, 'job.json'))
    const args = [file, path, '--width=1440', '--height=600', '--start=' + 34 * fps, ...flags]
    if (resume) args.push('--resume')
    run('scripts/sequence.mjs', ...args)
  }
}
run('tests/range-lift.mjs')
