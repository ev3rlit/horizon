import { compileRigResult } from './core-animation.js'
import { readSource, type Source } from './input.js'
import { unwrap, type Environment } from './protocol.js'

export async function prepareRig(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  const plan = doc.interpret((raw) => unwrap(compileRigResult(raw)))
  return { doc, plan }
}
