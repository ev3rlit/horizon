import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register } from 'tsx/esm/api'
import { models } from './model-inputs.mjs'
import { verifyModels } from './model-check.mjs'

// The test script preloads tsx so trial workers can resolve source imports.
// The main thread also maps the examples' public package imports to these
// same sources, even when the root package has a stale dist/core.
const unregister = register({ tsconfig: join(import.meta.dirname, 'tsconfig.models.json') })
const project = await mkdtemp(join(tmpdir(), 'everlight-models-'))
try {
  const { createRegistry } = await import('../src/index.ts')
  const { runCli } = await import('../src/cli.ts')
  const { localEnvironment } = await import('../src/node.ts')
  const examples = await models()
  assert.equal(examples.engine.compileGame, (await import('../src/core.ts')).compileGame)
  const registry = createRegistry()
  const cli = async (args, status = 0, input = '') => {
    const result = await runCli([...args, '--project', project, '--json'], registry, 'model', () =>
      localEnvironment(project, { stdin: async () => input }),
    )
    assert.equal(result.code, status, result.stdout || result.stderr)
    assert.equal(result.stderr, '')
    assert.equal(result.stdout.trimEnd().split('\n').length, 1)
    return JSON.parse(result.stdout)
  }
  const results = await verifyModels(project, cli, examples)
  console.log(JSON.stringify(results))
} finally {
  await unregister()
  await rm(project, { recursive: true, force: true })
}
