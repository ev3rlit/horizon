// Restore each measured revision in scratch space, then verify its *actual*
// browser programs. Run at the repository root. No checkout writes or GPU calls.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  liveProgram,
  comparisonInputs,
} from '../../../../../../../packages/rendering/tools/offline/native-live-source.mjs'
import { unpack } from '../../../../../../../packages/rendering/tools/offline/native-live-score.mjs'
import { digest } from '../../../../../../../packages/rendering/tools/offline/metrics.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const comparison = comparisonInputs(join(here, 'dependencies.json'))
const { candidates } = JSON.parse(readFileSync(join(here, '../usage.json'), 'utf8'))
const measured = candidates.filter((c) => c.status === 'accepted' || c.status === 'rejected')
const active = measured.filter((c) => c.status === 'accepted')
const files = new Set()
for (const c of measured) {
  assert(/^B[1-6]$/.test(c.id) && c.source === c.id + '.patch')
  const patch = readFileSync(join(here, c.source), 'utf8')
  for (const [, file] of patch.matchAll(/^\+\+\+ b\/(.+)$/gm)) {
    assert(/^packages\/rendering\/src\/[a-zA-Z0-9_/-]+\.ts$/.test(file))
    files.add(file)
  }
}
const [wanted, output] = process.argv.slice(2)
if (wanted) assert(output && (wanted === 'A' || measured.some((c) => c.id === wanted)))
const temporary = mkdtempSync(join(tmpdir(), 'trace-04-'))
const local = (file) => join(temporary, file)
const apply = (c, reverse = false) =>
  execFileSync('git', ['apply', '--no-index', ...(reverse ? ['--reverse'] : []), join(here, c.source)], {
    cwd: temporary,
  })
async function verify(label) {
  if (wanted && label !== wanted) return
  const reports = unpack(join(here, label + '.layers.json.gz'))
  const overrides = new Map([...files].map((file) => [resolve(file), readFileSync(local(file), 'utf8')]))
  for (const audit of [false, true]) {
    const mode = audit ? 'audit' : 'probe'
    const expected = new Set(
      Object.values(reports)
        .filter((r) => r.mode === mode)
        .map((r) => r.bundle),
    )
    const code = await liveProgram(audit, new Map([...comparison, ...overrides]))
    assert.deepEqual(expected, new Set([digest(code)]), label + ' ' + mode)
    if (output) {
      mkdirSync(output, { recursive: true })
      writeFileSync(join(output, audit ? 'audit.js' : 'bundle.js'), code, { flag: 'wx' })
    }
    console.log(label, mode, digest(code))
  }
}
try {
  for (const file of files) {
    mkdirSync(dirname(local(file)), { recursive: true })
    writeFileSync(local(file), readFileSync(file))
  }
  for (const c of active.toReversed()) apply(c, true)
  const original = readFileSync(join(here, '../../03-native/sources.sha256'), 'utf8')
  for (const line of original.trimEnd().split('\n')) {
    const [hash, file] = line.split('  ')
    assert.equal(digest(readFileSync(files.has(file) ? local(file) : file)), hash, file)
  }
  await verify('A')
  let label = 'A'
  for (const c of measured) {
    assert.equal(c.base, label)
    apply(c)
    await verify(c.id)
    if (c.status === 'accepted') label = c.id
    else apply(c, true)
  }
  for (const file of files) assert.deepEqual(readFileSync(local(file)), readFileSync(file))
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
