// Replay the recorded F1 audit without changing checkout settings or running another sample.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

const root = resolve(import.meta.dirname, '../../../..')
const feature = 'docs/features/execution-policy'
const phase = join(feature, '05')
const read = (name) => JSON.parse(readFileSync(join(root, phase, name), 'utf8'))
const sources = { ...read('freeze.json').files, ...read('inputs-F1.json').sources }
const settings = new Map([
  ['package.json', 'package.F1.json'],
  ['tsconfig.json', 'tsconfig.F1.json'],
])
const scratch = mkdtempSync(join(tmpdir(), 'everlight-f1-'))
try {
  for (const name of [
    ...Object.keys(sources),
    ...[
      '03/results/public-api.txt',
      '04/preflight-B1.json',
      '04/crosscheck.py',
      '04/B1/chrome-check.json',
      '04/B1/node-check.json',
    ].map((path) => join(feature, path)),
  ]) {
    const to = resolve(scratch, name)
    assert.ok(to.startsWith(scratch + sep), name)
    const from = settings.has(name) ? join(import.meta.dirname, settings.get(name)) : join(root, name)
    cpSync(from, to)
  }
  const cwd = join(scratch, phase)
  cpSync(join(root, phase), cwd, { recursive: true })
  // The original verifier checks both settings and every other source against the frozen hashes.
  execFileSync(process.execPath, ['verify.mjs'], { cwd, stdio: 'inherit' })
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
