import { fork, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { z } from 'zod'
import { interfaceCallSchema, type InterfaceCall, type InterfaceReply } from 'everlight-engine/interface'

const packet = z.strictObject({
  type: z.literal('interface.call'),
  id: z.int().positive(),
  readOnly: z.boolean(),
  call: interfaceCallSchema,
})
const codes = new Set([
  'interface.unavailable',
  'interface.stale',
  'interface.conflict',
  'interface.resync',
  'permission.denied',
  'schema.invalid',
])
const fail = (code = 'interface.unavailable') => ({ ok: false as const, error: { code } })
const unavailable = () => new Error('interface.unavailable')
type Dispatch = (call: InterfaceCall, medium: 'cli' | 'mcp', readOnly: boolean) => InterfaceReply
type Descriptor = {
  name: string
  description: string
  inputSchema: unknown
  annotations: { readOnlyHint: boolean }
}
type RpcResult = {
  id: number
  result?: {
    tools?: Descriptor[]
    structuredContent?: InterfaceReply
    content?: { type: string; text: string }[]
    isError?: boolean
  }
  error?: { code: number; message: string }
}

/** Inherit the authenticated connection's permission ceiling and lifetime. */
export function attachTools(client: {
  readOnly: boolean
  dispatch: Dispatch
  onReset(invalidate: () => void): () => void
}) {
  return openTools(client.dispatch, client.readOnly, client.onReset)
}

/** Attach child processes to one live connection. Reauthentication permanently invalidates this binding. */
export function openTools(
  dispatch: Dispatch,
  readOnly: boolean,
  onReset?: (invalidate: () => void) => () => void,
) {
  let active = true
  const children = new Set<ChildProcess>()
  const pending = new Map<
    number,
    { resolve: (response: RpcResult) => void; reject: (e: Error) => void }
  >()
  let sequence = 0
  let mcp: ChildProcess | undefined
  let negotiated: Promise<void> | undefined

  function requireActive() {
    if (!active) throw unavailable()
  }
  function launch(medium: 'cli' | 'mcp', args: string[]) {
    requireActive()
    const entry =
      medium === 'cli' ? '../../artifacts/cli/dist/everlight.mjs' : '../../scripts/runtime-mcp.mjs'
    const child = fork(new URL(entry, import.meta.url), args, {
      execArgv: [],
      stdio: ['pipe', 'pipe', 'ignore', 'ipc'],
      env: { ...process.env, EVERLIGHT_INTERFACE_CHANNEL: '1' },
    })
    children.add(child)
    child.once('close', () => children.delete(child))
    child.on('message', (raw) => {
      if (!child.connected) return
      const parsed = packet.safeParse(raw)
      if (!parsed.success) {
        child.kill()
        return
      }
      const { id, call } = parsed.data
      const restricted = readOnly || parsed.data.readOnly
      let reply: InterfaceReply
      try {
        if (!active) reply = fail()
        else if (restricted && (call.op === 'run' || call.op === 'confirm'))
          reply = fail('permission.denied')
        else {
          const result = dispatch(call, medium, restricted)
          reply = result.ok
            ? { ok: true, value: result.value }
            : fail(codes.has(result.error.code) ? result.error.code : undefined)
        }
      } catch {
        reply = fail()
      }
      // A synchronous host change can invalidate the connection while processing a call.
      if (child.connected)
        child.send({ type: 'interface.reply', id, reply: active ? reply : fail() }, (error) => {
          if (error) child.kill()
        })
    })
    return child
  }

  async function cli(args: string[]) {
    const boundary = args.indexOf('--')
    const argv = boundary < 0 ? [...args] : args.slice(0, boundary)
    if (!argv.length) argv.push('--help')
    if (!argv.includes('--json')) argv.push('--json')
    if (readOnly && !argv.includes('--read-only')) argv.push('--read-only')
    if (boundary >= 0) argv.push(...args.slice(boundary))
    const child = launch('cli', argv)
    child.stdin!.end()
    let output = ''
    child.stdout!.setEncoding('utf8').on('data', (chunk) => {
      output += chunk
    })
    const code = await new Promise<number>((resolve, reject) => {
      child.once('error', () => reject(unavailable()))
      child.once('close', (status) => (status === null ? reject(unavailable()) : resolve(status)))
    })
    requireActive()
    return { code, json: JSON.parse(output) }
  }

  function rejectPending() {
    for (const waiter of pending.values()) waiter.reject(unavailable())
    pending.clear()
  }

  function request(method: string, params: Record<string, unknown>) {
    requireActive()
    const id = ++sequence
    return new Promise<RpcResult>((resolve, reject) => {
      pending.set(id, { resolve, reject })
      mcp!.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }

  async function start() {
    mcp = launch('mcp', readOnly ? ['--read-only'] : [])
    const stream = createInterface({ input: mcp.stdout! })
    stream.on('line', (line) => {
      const msg = JSON.parse(line) as RpcResult
      const waiter = pending.get(msg.id)
      pending.delete(msg.id)
      if (active) waiter?.resolve(msg)
    })
    mcp.once('error', rejectPending)
    mcp.once('close', rejectPending)
    mcp.stdin!.on('error', rejectPending)
    const init = await request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'interface-example', version: '1' },
    })
    if (!init.result) throw unavailable()
    requireActive()
    mcp.stdin!.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  }

  async function rpc(method: string, params: Record<string, unknown>) {
    await (negotiated ??= start())
    if (!mcp?.connected) throw unavailable()
    const response = await request(method, params)
    requireActive()
    return response
  }

  async function describe() {
    const { result } = await rpc('tools/list', {})
    if (!result?.tools) throw unavailable()
    return result.tools
  }
  let unsubscribe: (() => void) | undefined
  let closing: Promise<void> | undefined
  function close() {
    if (closing) return closing
    active = false
    unsubscribe?.()
    rejectPending()
    closing = Promise.all(
      [...children].map(
        (child) =>
          new Promise<void>((resolve) => {
            child.once('close', () => resolve())
            child.stdin!.end()
            if (child !== mcp) child.kill()
          }),
      ),
    ).then(() => {})
    return closing
  }
  unsubscribe = onReset?.(() => {
    void close()
  })
  return {
    cli,
    describe,
    async list() {
      return (await describe()).map((tool) => tool.name)
    },
    call: (name: string, args: Record<string, unknown>) => rpc('tools/call', { name, arguments: args }),
    close,
  }
}
