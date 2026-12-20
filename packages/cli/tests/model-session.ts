import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { project } from './sessions.js'
import { runCli } from '../src/cli.js'
import { createRegistry } from '../src/index.js'
import { localEnvironment } from '../src/node.js'

const registry = createRegistry()
export async function opening(t: TestContext) {
  const p = await project(t)
  async function run(args: string[], status = 0, body?: unknown) {
    const words = [...args]
    words.splice(words.includes('--') ? words.indexOf('--') : words.length, 0, ...p.flags, '--json')
    const r = await runCli(words, registry, 'model', () =>
      localEnvironment(p.dir, { stdin: async () => JSON.stringify(body) }),
    )
    assert.equal(r.code, status, r.stdout || r.stderr)
    assert.equal(r.stderr, '')
    return JSON.parse(r.stdout)
  }
  return { ...p, run }
}
