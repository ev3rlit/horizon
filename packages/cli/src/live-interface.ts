import { z } from 'zod'
import { exchangeInterface, interfaceOperations } from '../../../scripts/runtime-interface.mjs'
import { reject } from './protocol.js'
import { operation, type Resource } from './registry.js'

/** Register live commands only in a CLI child bound to an authenticated host. */
export function interfaceResources(): Resource[] {
  const resources = new Map<string, Resource>()
  for (const { kind, verb, op, shape, summary } of interfaceOperations) {
    const key = kind === 'interface-request' ? 'ref' : 'id'
    const fields = { ...shape }
    delete fields[key]
    const effect = verb === 'get' ? 'read' : 'control'
    const endpoint = operation({
      verb,
      summary,
      id: op === 'get' ? 'optional' : 'required',
      permissions: [effect],
      effect,
      args: z.strictObject(fields),
      result: z.json(),
      async run({ command, env }, args) {
        const id = command.resource.id
        const query = id === undefined ? args : { ...args, [key]: id }
        const result = await exchangeInterface(op, query, !env.permissions.includes('control'))
        if (!result.ok) reject(result.error.code, [], '현재 연결에서 요청을 완료할 수 없습니다.')
        return result.value
      },
    })
    const prior = resources.get(kind)
    resources.set(kind, {
      kind,
      summary: prior?.summary ?? summary,
      operations: [...(prior?.operations ?? []), endpoint],
    })
  }
  return [...resources.values()]
}
