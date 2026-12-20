import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRegistry } from '../src/index.ts'
import { runCli } from '../src/cli.ts'
import { localEnvironment } from '../src/node.ts'
import { buildEncounter, verifyEncounter } from './encounter-check.mjs'

const project = await mkdtemp(join(tmpdir(), 'everlight-encounter-'))
try {
  const registry = createRegistry()
  const cli = async (args, code = 0, input = '') => {
    const response = await runCli([...args, '--project', project, '--json'], registry, 'encounter', () =>
      localEnvironment(project, { stdin: async () => input }),
    )
    assert.equal(response.code, code, response.stdout || response.stderr)
    assert.equal(response.stderr, '')
    assert.equal(response.stdout.trimEnd().split('\n').length, 1)
    return JSON.parse(response.stdout)
  }
  if (process.argv.includes('--emit-game'))
    console.log(JSON.stringify(await buildEncounter(project, cli), null, 2))
  else console.log(JSON.stringify(await verifyEncounter(project, cli)))
} finally {
  await rm(project, { recursive: true, force: true })
}
