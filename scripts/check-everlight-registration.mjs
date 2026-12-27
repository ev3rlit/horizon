/** Run with Node and optionally a Codex executable path. No thread, model or login is needed. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const root = realpathSync(resolve(import.meta.dirname, '..'))
const skill = realpathSync(join(root, 'skills/everlight/SKILL.md'))
const cwds = [root, join(root, 'examples/passage')]
const home = mkdtempSync(join(tmpdir(), 'everlight-registration-'))
const options = [
  'analytics.enabled=false',
  'features.apps=false',
  'features.plugins=false',
  'features.memories=false',
  'features.hooks=false',
  'web_search="disabled"',
]

async function list() {
  const child = spawn(
    process.argv[2] ?? 'codex',
    ['app-server', '--stdio', ...options.flatMap((value) => ['-c', value])],
    {
      cwd: root,
      env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: home, TMPDIR: home, LANG: 'en_US.UTF-8' },
      stdio: ['pipe', 'pipe', 'ignore'],
    },
  )
  let failure
  child.on('error', (e) => {
    failure = e.code
  })
  child.stdin.on('error', (e) => {
    failure ??= e.code
  })
  const closed = new Promise((done) => child.once('close', done))
  const timeout = setTimeout(() => {
    failure = 'timeout'
    child.kill('SIGKILL')
  }, 15000)
  const send = (method, params, id) => child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
  try {
    send('initialize', { clientInfo: { name: 'everlight_skills', version: '1' } }, 1)
    for await (const line of createInterface({ input: child.stdout })) {
      const message = JSON.parse(line)
      if (message.error) throw Error('Codex RPC error ' + message.error.code)
      if (message.id === 1) {
        send('initialized', {})
        send('skills/list', { cwds, forceReload: true }, 2)
      }
      if (message.id === 2) return message.result.data
    }
    throw Error('Codex skills/list failed: ' + (failure ?? 'no response'))
  } finally {
    child.stdin.end()
    child.kill()
    await closed
    clearTimeout(timeout)
  }
}

try {
  const entries = await list()
  assert.equal(entries.length, cwds.length)
  for (const cwd of cwds) {
    const label = cwd === root ? '.' : 'examples/passage'
    const entry = entries.find((row) => row.cwd === cwd)
    assert.ok(entry, label + ' missing from skills/list')
    assert.equal(entry.errors.length, 0, label + ' skill discovery errors')
    const matches = entry.skills.filter((s) => s.name === 'everlight')
    assert.equal(matches.length, 1, label + ' needs one Everlight skill')
    const [found] = matches
    assert.equal(found.scope, 'repo')
    assert.equal(found.enabled, true)
    assert.ok(realpathSync(found.path) === skill, label + ' resolved a different SKILL.md')
    console.log(label + ' · everlight · repo · enabled · skills/everlight/SKILL.md')
  }
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Invalid Codex RPC response' : error.message)
  process.exitCode = 1
} finally {
  rmSync(home, { recursive: true, force: true })
}
