// Rebuild both revisions outside the checkout. HEAD alone lacks the uncommitted 03 baseline.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = fileURLToPath(new URL('../../../../', import.meta.url))
const changes = JSON.parse(
  readFileSync(join(source, 'docs/features/execution/measurements/changes.json')),
)
// Keep the original 03/04 pairs reproducible after the independent review.
changes.verified = JSON.parse(
  readFileSync(join(source, 'docs/features/execution/measurements/verification-changes.json')),
)
const candidate = process.argv[2] ?? 'combined'
assert.ok(
  ['combined', 'control'].includes(candidate) || Object.hasOwn(changes, candidate),
  'Unknown experiment',
)
const dir = mkdtempSync(join(tmpdir(), 'everlight-replay-'))
const before = join(dir, 'before')
const after = join(dir, 'after')
mkdirSync(before)
for (const file of [
  'package.json',
  'tsconfig.json',
  'tsconfig.core.json',
  'packages/engine/src',
  'packages/rendering/src',
  'packages/rendering/tools',
  'packages/rendering/package.json',
  'packages/rendering/tsconfig.json',
  'examples/rendering/tsconfig.json',
  'examples/rendering/execution',
  'examples/rendering/physical',
  'examples/rendering/materials',
  'libraries/materials',
])
  cpSync(join(source, file), join(before, file), { recursive: true })

// Resolve the archived gravel patch in the private tree without modifying the measurement ledger.
const relocate = (text) =>
  text.replaceAll('examples/rendering/materials/gravel.ts', 'libraries/materials/gravel.ts')
function apply(cwd, change, reverse = false) {
  function verify(column) {
    for (const [file, hashes] of Object.entries(change.sha256)) {
      const actual = createHash('sha256')
        .update(readFileSync(join(cwd, relocate(file))))
        .digest('hex')
      assert.equal(actual, hashes[column], 'Source differs from the recorded experiment: ' + file)
    }
  }
  verify(reverse ? 1 : 0)
  execFileSync('git', ['apply', '--no-index', ...(reverse ? ['-R'] : []), '-'], {
    cwd,
    input: relocate(change.patch),
  })
  verify(reverse ? 0 : 1)
}
apply(before, changes.verified, true)
for (const change of Object.values(changes)) if (change.adopted) apply(before, change, true)
cpSync(before, after, { recursive: true })
if (candidate === 'combined' || changes[candidate]?.start === '04') {
  for (const change of Object.values(changes)) if (change.adopted) apply(after, change)
}
if (candidate !== 'combined' && candidate !== 'control') {
  if (changes[candidate].start === 'timing') apply(after, changes.timing)
  apply(after, changes[candidate])
}
for (const cwd of [before, after]) {
  symlinkSync(join(source, 'node_modules'), join(cwd, 'node_modules'), 'dir')
  execFileSync(join(source, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.core.json'], {
    cwd,
    stdio: ['ignore', 2, 2],
  })
}
writeFileSync(join(dir, 'experiment.json'), JSON.stringify({ candidate, node: process.version }) + '\n')
console.log(dir)
