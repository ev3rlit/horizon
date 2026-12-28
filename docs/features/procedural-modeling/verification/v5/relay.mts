// Use the packaged CLI for both directions. Never overwrite a browser's evidence.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { constants, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
const [input, dir] = process.argv.slice(2)
const folder = resolve(dir)
mkdirSync(folder)
const file = 'relay.model.json'
const path = join(folder, file)
copyFileSync(input, path, constants.COPYFILE_EXCL)
function run(cmd: string, ...args: string[]) {
  const out = execFileSync(
    process.execPath,
    [
      'artifacts/cli/dist/everlight.mjs',
      cmd,
      'model',
      '--project',
      folder,
      '-f',
      file,
      '--json',
      ...args,
    ],
    { encoding: 'utf8' },
  )
  const reply = JSON.parse(out)
  assert.ok(reply.ok)
  return reply.value
}
const first = run('inspect', '--part', 'wheel_rubberRearR')
const args = ['--call', 'talus', '--field', 'bedLength', '--value', '1910']
const dry = run('edit', ...args, '--dry-run', '--read-only')
assert.deepEqual(readFileSync(path), readFileSync(input))
const applied = run('edit', ...args, '--expected-revision', first.revision)
const last = run('inspect', '--part', 'wheel_rubberRearR')
assert.equal(last.model.instances, 198)
assert.equal(last.model.values.bedLength, 1910)
assert.equal(applied.savedRevision, last.revision)
assert.equal(dry.nextRevision, applied.nextRevision)
assert.equal(dry.model.digest, last.model.digest)
writeFileSync(
  join(folder, 'report.json'),
  JSON.stringify(
    { from: first.model, to: last.model, revision: last.revision, phase: 'complete' },
    null,
    2,
  ),
)
console.log(first.model.values.bedLength, '->', last.model.values.bedLength, last.model.digest)
