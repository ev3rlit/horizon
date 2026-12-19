import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { root } from './process.js'

test('the documented walkthrough creates an isolated and resumable project, also with spaces in paths', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'Everlight tutorial '))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const { stdout } = await promisify(execFile)('bash', ['packages/cli/examples/walkthrough.sh'], {
    cwd: root,
    env: { ...process.env, TMPDIR: tmp },
    timeout: 90000,
  })
  const { directory, ...summary } = JSON.parse(stdout)
  assert.ok(directory.startsWith(tmp + '/everlight-demo.'))
  assert.deepEqual(summary, { speed: 3.2, east: 510, west: 470, event: 'output.cold' })
  const request = JSON.parse(await readFile(join(directory, 'scout.command.json'), 'utf8'))
  assert.equal(request.context.project, directory)
  const session = JSON.parse(await readFile(join(directory, '.everlight.session.summit.json'), 'utf8'))
  assert.equal(session.generation, 2)
})
