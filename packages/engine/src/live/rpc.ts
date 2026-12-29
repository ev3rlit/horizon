import { visit } from 'jsonc-parser'
import { walkData } from '../declarations.js'
import { EngineFault, issue } from '../result.js'
import { liveMethods, type LiveParams, type LiveVerb } from './schema.js'

/** One connection's ordered output. The host owns framing, authentication and backpressure. */
export interface LivePeer {
  id: string
  kind: 'http' | 'ws' | 'unix' | 'stdio'
  send(notification: unknown): void
  onClose(callback: () => void, subscriptionId: string): void
  release?(subscriptionId: string): void
  /** Optional host-local timing hook for a single received frame. Never sent to clients. */
  mark?(phase: 'accepted' | 'committed', order: number): void
}
type Invoke = (verb: LiveVerb, params: LiveParams, token: string, peer?: LivePeer) => unknown
type Id = string | number | null
function error(id: Id, code: number, message: string, data?: unknown) {
  return { jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } }
}
// Modeling uses a literal "prototype" member for an existing function reference.
// Accept it only in a model group item, never in property paths or arbitrary data.
function modelReference(root: unknown, path: readonly (string | number)[], ref: unknown) {
  let offset = 0
  if (Array.isArray(root)) root = root[Number(path[offset++])]
  if (!root || typeof root !== 'object' || !ref || typeof ref !== 'object') return false
  let params = root as LiveParams
  if (path[offset] === 'params') {
    if (params.method !== 'live.apply') return false
    params = params.params
    offset++
  }
  if (params.target?.kind !== 'model' || path[offset++] !== 'progress') return false
  if (
    typeof (ref as LiveParams).call !== 'string' ||
    Object.keys(ref).some((k) => k !== 'call' && k !== 'with')
  )
    return false
  const [field, index, child, row, end] = path.slice(offset)
  if (typeof index !== 'number') return false
  switch (params.progress?.kind) {
    case 'append':
      return field === 'items' && child === 'prototype' && path.length === offset + 3
    case 'start':
      return (
        field === 'sections' &&
        child === 'items' &&
        typeof row === 'number' &&
        end === 'prototype' &&
        path.length === offset + 5
      )
    case 'revise':
      return field === 'edits' && child === 'item' && row === 'prototype' && path.length === offset + 4
    default:
      return false
  }
}
/** Enforce strict JSON including duplicate decoded keys, bounded depth and finite numeric data. */
export function parseLiveJSON(text: string): unknown {
  if (byteSize(text) > 8 * 1024 * 1024) throw Error('live.size')
  const value: unknown = JSON.parse(text)
  walkData(value, {
    checked(v, path) {
      if (path.at(-1) === 'prototype' && !modelReference(value, path, v)) throw Error('live.key')
      if (typeof v === 'string' && path.at(-1) === 'path' && v.split('/').some(unsafe))
        throw Error('live.path')
    },
  })
  const keys: Set<string>[] = []
  visit(text, {
    onObjectBegin() {
      keys.push(new Set())
    },
    onObjectProperty(key) {
      const current = keys.at(-1)!
      if (current.has(key) || (key !== 'prototype' && unsafe(key))) throw Error('live.key')
      current.add(key)
    },
    onObjectEnd() {
      keys.pop()
    },
  })
  return value
}
function unsafe(key: string) {
  return ['__proto__', 'constructor', 'prototype'].includes(key)
}
export function byteSize(text: string) {
  // No Node or DOM dependencies in a headless engine.
  let bytes = 0
  for (const c of text) {
    const point = c.codePointAt(0)!
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4
  }
  return bytes
}
export function createDispatcher(invoke: Invoke) {
  let pending = 0
  async function one(item: unknown, token: string, peer?: LivePeer) {
    if (!item || typeof item !== 'object' || Array.isArray(item))
      return error(null, -32600, 'Invalid Request')
    const input = item as Record<string, unknown>
    const id = input.id
    if (
      input.jsonrpc !== '2.0' ||
      typeof input.method !== 'string' ||
      Object.keys(input).some((k) => !['jsonrpc', 'method', 'params', 'id'].includes(k)) ||
      !(
        id === undefined ||
        id === null ||
        typeof id === 'string' ||
        (typeof id === 'number' && Number.isSafeInteger(id))
      )
    )
      return error(null, -32600, 'Invalid Request')
    const verb = input.method.slice(5) as LiveVerb
    const notify = id === undefined
    if (!input.method.startsWith('live.') || !Object.hasOwn(liveMethods, verb))
      return notify ? undefined : error(id, -32601, 'Method not found')
    const spec = liveMethods[verb]
    if (notify && spec.mode !== 'read') return
    const parsed = spec.schema.safeParse(input.params === undefined ? {} : input.params)
    if (!parsed.success)
      return notify
        ? undefined
        : error(id, -32602, 'Invalid params', { path: parsed.error.issues[0]?.path })
    if (pending >= 128) return notify ? undefined : error(id, -32001, 'live.busy', issue('live.busy'))
    pending++
    try {
      const result = await invoke(verb, parsed.data, token, peer)
      if (!notify) return { jsonrpc: '2.0', id, result }
    } catch (e) {
      if (!notify)
        return e instanceof EngineFault
          ? error(id, -32001, e.data.code, e.data)
          : error(id, -32603, 'Internal error')
    } finally {
      pending--
    }
  }
  return async (text: string, token: string, peer?: LivePeer) => {
    let value
    try {
      value = parseLiveJSON(text)
    } catch {
      return error(null, -32700, 'Parse error')
    }
    if (!Array.isArray(value)) return one(value, token, peer)
    if (!value.length) return error(null, -32600, 'Invalid Request')
    if (value.length > 128) return error(null, -32001, 'live.busy', issue('live.busy'))
    const responses = (await Promise.all(value.map((item) => one(item, token, peer)))).filter(
      (reply) => reply !== undefined,
    )
    return responses.length ? responses : undefined
  }
}
