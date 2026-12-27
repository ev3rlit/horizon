// Reconstruct the two measured source trees even when HEAD predates the uncommitted joint 03.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = fileURLToPath(new URL('../../../../', import.meta.url))
const manifest = JSON.parse(
  readFileSync(join(source, 'docs/features/execution/v2/measurements/changes.json')),
)
const choice = process.argv[2] ?? 'control'
assert(choice === 'control' || Object.hasOwn(manifest.candidates, choice), 'Unrecorded candidate')
const out = mkdtempSync(join(tmpdir(), 'everlight-v2-'))
const a = join(out, 'A'),
  b = join(out, 'B')
const hash = (path) =>
  existsSync(path) ? createHash('sha256').update(readFileSync(path)).digest('hex') : null
function patch(root, entry) {
  const verify = (index) => {
    for (const [path, hashes] of Object.entries(entry.files))
      assert.equal(hash(join(root, path)), hashes[index], 'Source mismatch: ' + path)
  }
  verify(0)
  if (entry.patch)
    execFileSync('git', ['apply', '--no-index', '-'], {
      cwd: root,
      input: entry.patch,
    })
  verify(1)
}
function overlay(root, { copies, changes }, original) {
  // Rebuild files that have evolved since 04 from the archived commit. The
  // original manifest still decides which bytes can enter a measured tree.
  patch(root, original)
  for (const [file, expected] of Object.entries(copies)) {
    if (!Object.hasOwn(original.files, file)) cpSync(join(source, file), join(root, file))
    assert.equal(hash(join(root, file)), expected, 'Source mismatch: ' + file)
  }
  patch(root, changes)
}
const settings = [
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'examples/rendering/tsconfig.joint.json',
  'examples/rendering/tsconfig.json',
]
const packages = ['packages/engine/src', 'packages/rendering/src']
function check(root, expected) {
  const files = [
    ...settings,
    ...manifest.fixtures,
    ...packages.flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => join(e.parentPath, e.name).slice(root.length + 1)),
    ),
  ]
  const digest = createHash('sha256')
  for (const path of files.sort()) digest.update(path + '\0' + hash(join(root, path)) + '\n')
  assert.equal(digest.digest('hex'), expected, 'Measured tree has changed')
  assert.equal(hash(join(root, 'tsconfig.core.json')), manifest.coreConfig)
}
// Other features can add modules and edit the same files while a long measurement runs.
// Extract only the measured paths, then apply the recorded uncommitted changes in isolation.
const { commit, paths } = manifest.source
const archive = execFileSync('git', ['archive', '--format=tar', commit, '--', ...paths], {
  cwd: source,
  maxBuffer: 32 * 1024 * 1024,
})
mkdirSync(a)
execFileSync('tar', ['-xf', '-'], { cwd: a, input: archive })
const original = JSON.parse(
  readFileSync(join(source, 'docs/features/execution/v2/measurements/restore-03.json')),
)
overlay(a, manifest.source, original.source)
check(a, manifest.base)
cpSync(a, b, { recursive: true })
const selected = manifest.candidates[choice]
if (selected) patch(b, selected)
check(b, selected?.tree ?? manifest.base)
assert(!process.argv[3] || process.argv[3] === '--rendering')
for (const cwd of [a, b]) {
  if (process.argv[3]) overlay(cwd, manifest.rendering, original.rendering)
  symlinkSync(join(source, 'node_modules'), join(cwd, 'node_modules'), 'dir')
  execFileSync(join(source, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.core.json'], {
    cwd,
    stdio: ['ignore', 2, 2],
  })
}
console.log(out)
