import type { LiveTarget, LiveParams } from '../../../engine/src/live/schema'

export type Snapshot = LiveParams & {
  target: LiveTarget
  revision: number | null
  inputVersion: number
  cursor: number
  nextSequence: number
  writer: string
  progress?: { run: number; previewId?: string; [key: string]: unknown }
}
/** A structural preview can change without a new source revision or input value. */
export function sameDisplay(a: Snapshot | undefined, b: Snapshot) {
  return (
    a !== undefined &&
    a.writer === b.writer &&
    a.target.kind === b.target.kind &&
    a.target.id === b.target.id &&
    a.target.generation === b.target.generation &&
    a.inputVersion === b.inputVersion &&
    a.revision === b.revision &&
    a.progress?.previewId === b.progress?.previewId
  )
}
type Event = { subscriptionId: string; cursor: number; snapshot: Snapshot }
type Listener = (value: Snapshot) => void

/** One WebSocket per editor window. Only a one-use same-origin ticket enters the browser. */
export async function openConnection() {
  const response = await fetch('/api/live-ticket', {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
  })
  if (!response.ok) throw Error('Live Runtime 세션을 확인하세요.')
  const { port, ticket } = await response.json()
  if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof ticket !== 'string')
    throw Error('live.ticket')
  const socket = new WebSocket('ws://127.0.0.1:' + port + '/bridge/live')
  let serial = 0
  const pending = new Map<number, { resolve: (value: LiveParams) => void; reject: (e: Error) => void }>()
  const listeners = new Map<string, (event: Event) => void>()
  let lost!: () => void
  const closed = new Promise<void>((resolve) => {
    lost = resolve
  })
  socket.onmessage = (e) => {
    const { id, method, params, error, result } = JSON.parse(e.data)
    if (method === 'live.changed') listeners.get(params.subscriptionId)?.(params)
    else if (error) pending.get(id)?.reject(Error(error.data?.code ?? error.message))
    else pending.get(id)?.resolve(result)
  }
  socket.onclose = () => {
    for (const request of pending.values()) request.reject(Error('live.closed'))
    listeners.clear()
    lost()
  }
  function call(method: string, params: LiveParams = {}): Promise<LiveParams> {
    if (socket.readyState !== WebSocket.OPEN) return Promise.reject(Error('live.closed'))
    const id = ++serial
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(Error('live.timeout'))
      }, 15000)
      const finish = () => {
        clearTimeout(timer)
        pending.delete(id)
      }
      pending.set(id, {
        resolve(value) {
          finish()
          resolve(value)
        },
        reject(e) {
          finish()
          reject(e)
        },
      })
      try {
        socket.send(JSON.stringify({ jsonrpc: '2.0', method: 'live.' + method, id, params }))
      } catch (e) {
        finish()
        reject(e)
      }
    })
  }
  try {
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve()
      socket.onerror = () => reject(Error('live.connection'))
      void closed.then(() => reject(Error('live.closed')))
    })
    const { session } = await call('attach', { token: ticket })
    const { targets } = await call('list')
    async function subscribe(target: LiveTarget, receive: Listener, cursor?: number) {
      const initial = (await call('subscribe', { target, cursor })) as Event
      let seen = -1
      const accept = ({ cursor, snapshot }: Event) => {
        if (cursor <= seen) return
        seen = cursor
        receive(snapshot)
      }
      listeners.set(initial.subscriptionId, accept)
      accept(initial)
      return () => {
        listeners.delete(initial.subscriptionId)
        void call('unsubscribe', { target, subscriptionId: initial.subscriptionId }).catch(() => {})
      }
    }
    return {
      session,
      targets: targets.map((x: LiveParams) => x.target) as LiveTarget[],
      subscribe,
      call,
      closed,
      close: () => socket.close(),
    }
  } catch (e) {
    socket.close()
    throw e
  }
}

/** Resume reading the same session and target on reconnect. Never replay an uncertain edit. */
export function follow(
  kind: LiveTarget['kind'],
  id: string,
  receive: Listener,
  problem: (e: unknown) => void,
) {
  let connection: Awaited<ReturnType<typeof openConnection>> | undefined, latest: Snapshot | undefined
  let stopped = false,
    retry: number | undefined,
    session: string | undefined
  async function open() {
    let fresh: Awaited<ReturnType<typeof openConnection>> | undefined
    try {
      fresh = await openConnection()
      if (stopped) {
        fresh.close()
        return
      }
      const target = fresh.targets.find((t) => t.kind === kind && t.id === id)
      if (
        !target ||
        (latest && (session !== fresh.session || target.generation !== latest.target.generation))
      ) {
        stopped = true
        throw Error('live.target')
      }
      connection = fresh
      session = fresh.session
      await fresh.subscribe(
        target,
        (snapshot) => {
          if (connection === fresh) {
            latest = snapshot
            receive(snapshot)
          }
        },
        latest?.cursor,
      )
      await fresh.closed
      if (!stopped) problem(Error('live.disconnected'))
    } catch (e) {
      fresh?.close()
      if (!stopped || !connection) problem(e)
    }
    if (connection === fresh) connection = undefined
    if (!stopped) retry = window.setTimeout(open, 1000)
  }
  void open()
  async function request(verb: string, params: LiveParams) {
    const current = connection,
      target = latest?.target
    if (!current || !target) throw Error('live.disconnected')
    const result = await current.call(verb, { target, ...params })
    if (current !== connection) throw Error('live.closed')
    return result
  }
  let writes: Promise<unknown> = Promise.resolve()
  function change(verb: 'apply' | 'execute', data: LiveParams) {
    const previous = connection
    const send = async () => {
      if (!previous || previous !== connection) throw Error('live.disconnected')
      const { writer, nextSequence } = await request('observe', {})
      const result = await request(verb, { ...data, changeId: { writer, sequence: nextSequence } })
      if (result.status !== 'applied') throw Error(result.error?.code ?? 'live.' + result.status)
      return result
    }
    const job = writes.then(send, send)
    writes = job
    return job
  }
  return {
    source: () => request('query', { source: true }),
    preview: (run: number, previewId: string) =>
      request('query', { query: { progress: { run, previewId } } }),
    apply: (edit: LiveParams) => change('apply', { baseRevision: latest?.revision, ...edit }),
    execute: (operation: LiveParams) => change('execute', { operation }),
    close() {
      stopped = true
      clearTimeout(retry)
      connection?.close()
      connection = undefined
    },
  }
}
export type Connection = ReturnType<typeof follow>
