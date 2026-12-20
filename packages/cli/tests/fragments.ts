import assert from 'node:assert/strict'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'

// Exercise the same argv, authority and result checks without starting a
// process per ingredient. A read outside the supplied inputs must fail.
const registry = createRegistry()
type Documents = Record<string, unknown>

export function invokeFragment(args: string[], inputs: Documents = {}) {
  const read = async (path: string) => {
    assert.ok(Object.hasOwn(inputs, path), 'unexpected input ' + path)
    return JSON.stringify(inputs[path])
  }
  return execute(
    parseArgv(args, registry, 'build').command,
    {
      project: '.',
      permissions: Object.keys(inputs).length ? ['read', 'filesystem'] : ['read'],
      read,
      stdin: () => read('-'),
    },
    registry,
  )
}

export async function fragment(args: string[], inputs?: Documents) {
  const response = await invokeFragment(args, inputs)
  assert.ok(response.ok, JSON.stringify(response))
  return response.value
}
