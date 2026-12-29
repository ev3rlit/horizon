import { z } from 'zod'
import { liveMethods, parseLiveJSON, type LiveVerb } from '../../engine/src/live/index.js'
import type { connectLive as connector } from '../../../scripts/live/client.mjs'
import { readText } from './input.js'
import { inputFile, reject, text } from './protocol.js'
import { operation, type Resource } from './registry.js'

function readMethod(method: unknown) {
  if (typeof method !== 'string' || !method.startsWith('live.')) return false
  const name = method.slice(5) as LiveVerb
  return Object.hasOwn(liveMethods, name) && liveMethods[name].mode === 'read'
}
function readBatch(input: unknown, canWrite: boolean) {
  if (!Array.isArray(input))
    reject('live.batch', ['arguments', 'file'], 'JSON-RPC 요청 배열이 필요합니다.')
  if (!canWrite && input.some((item) => !readMethod(item?.method)))
    reject('permission.denied', ['permissions'], '읽기 전용 배치에 변경 요청을 넣을 수 없습니다.')
  if (input.some((item) => item?.method === 'live.ticket' || item?.method === 'live.attach'))
    reject('live.method', ['arguments', 'file'], '접속용 요청은 배치에 넣을 수 없습니다.')
  return input
}
/** Bind only to the trusted local executable. The player and MCP registries stay isolated. */
export function liveResource(connectLive: typeof connector): Resource {
  const verbs = (Object.keys(liveMethods) as LiveVerb[]).filter((k) =>
    ['read', 'write'].includes(liveMethods[k].mode),
  )
  return {
    kind: 'live',
    summary: 'Operate a running Live Runtime session',
    operations: [...verbs, 'batch' as const].map((verb) => {
      const batch = verb === 'batch'
      const read = batch || liveMethods[verb].mode === 'read'
      const file = inputFile('JSON params or a JSON-RPC batch (- for stdin)')
      return operation({
        verb,
        summary: batch ? 'Send independent JSON-RPC calls' : liveMethods[verb].summary,
        effect: read ? 'read' : 'control',
        permissions: read ? ['read', 'filesystem'] : ['read', 'filesystem', 'control'],
        args: z.strictObject({
          live: text.describe('Local live session descriptor'),
          transport: z.enum(['http', 'ws', 'unix', 'stdio']).optional(),
          file: verb === 'list' ? file.optional() : file,
        }),
        result: z.json(),
        async run({ env }, { live, transport, file }) {
          const raw = file === undefined ? '{}' : await readText(env, file)
          let input: unknown
          try {
            input = parseLiveJSON(raw)
          } catch {
            reject('live.json', ['arguments', 'file'], '올바른 JSON을 지정하세요.')
          }
          if (batch) readBatch(input, env.permissions.includes('control'))
          try {
            const client = await connectLive(live, transport, {
              project: env.project,
              signal: env.signal,
            })
            try {
              return batch
                ? ((await client.request(input)) ?? null)
                : await client.call('live.' + verb, input)
            } finally {
              client.close()
            }
          } catch (error) {
            const { code, data } = error as { code?: string | number; data?: { code?: string } }
            const name = data?.code ?? code
            reject(
              typeof name === 'string' && /^live\.[a-zA-Z0-9]+$/.test(name) ? name : 'live.connection',
              ['arguments', 'live'],
              'Live Runtime 호출에 실패했습니다.',
              typeof code === 'number' ? { rpc: code } : {},
            )
          }
        },
      })
    }),
  }
}
