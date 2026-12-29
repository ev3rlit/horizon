import { fstatSync } from 'node:fs'
import { Socket, createConnection } from 'node:net'
import { once } from 'node:events'
import { lines, writeLine } from './lines.mjs'
import { readLive, socketPath, timeout, unavailable } from './descriptor.mjs'
export { readLive }

function pipes() {
  try {
    for (const fd of [3, 4]) {
      const stat = fstatSync(fd)
      if (!stat.isSocket() && !stat.isFIFO()) throw unavailable()
    }
    return {
      input: new Socket({ fd: 3, readable: true, writable: false }),
      output: new Socket({ fd: 4, readable: false, writable: true }),
    }
  } catch {
    throw unavailable()
  }
}

function result(response) {
  const error = response?.error
  if (error) throw Object.assign(new Error(error.message), { code: error.code, data: error.data })
  if (!response || !Object.hasOwn(response, 'result')) throw unavailable('live.invalidResponse')
  return response.result
}

function identifiers(message) {
  const items = Array.isArray(message) ? message : [message]
  if (!items.length) return [null]
  const ids = []
  for (const item of items) {
    if (
      item?.jsonrpc !== '2.0' ||
      typeof item.method !== 'string' ||
      Object.keys(item).some((k) => !['id', 'method', 'jsonrpc', 'params'].includes(k))
    )
      ids.push(null)
    else if (item.id !== undefined)
      ids.push(typeof item.id === 'string' || Number.isSafeInteger(item.id) ? item.id : null)
  }
  return ids
}

function checkReply(response, ids, batch) {
  if ((response !== undefined) !== !!ids.length || (ids.length && batch !== Array.isArray(response)))
    throw unavailable('live.invalidResponse')
  const expected = new Map()
  for (const id of ids) expected.set(id, (expected.get(id) ?? 0) + 1)
  for (const item of Array.isArray(response) ? response : response === undefined ? [] : [response]) {
    if (
      item?.jsonrpc !== '2.0' ||
      !expected.has(item.id) ||
      Object.hasOwn(item, 'result') === Object.hasOwn(item, 'error')
    )
      throw unavailable('live.invalidResponse')
    if (expected.get(item.id) === 1) expected.delete(item.id)
    else expected.set(item.id, expected.get(item.id) - 1)
  }
  if (expected.size) throw unavailable('live.invalidResponse')
  return response
}

/** Open one adapter to a local session. No automatic fallback or mutation retries. */
export async function connectLive(file, transport, { project, input, output, signal, onError } = {}) {
  const config = await readLive(file, project)
  const kind = transport ?? config.defaultTransport
  if (!Object.hasOwn(config.endpoints, kind)) throw unavailable('live.transportUnsupported')
  const endpoint = config.endpoints[kind]
  const authority = '127.0.0.1:' + endpoint
  const url = 'http://' + authority + '/api/live'
  const authorization = 'Bearer ' + config.token
  const controller = new AbortController()
  const subscriptions = new Map()
  const pending = new Map()
  let sequence = 0
  let send, dispose
  function close(error) {
    if (controller.signal.aborted) return
    signal?.removeEventListener('abort', close)
    controller.abort()
    for (const item of new Set(pending.values()))
      item.fail(error instanceof Error ? error : unavailable())
    subscriptions.clear()
    dispose?.()
  }

  function changed(params) {
    const item = subscriptions.get(params.subscriptionId)
    if (item && params.cursor > item.cursor) {
      item.cursor = params.cursor
      try {
        item.update(params)
      } catch (error) {
        onError?.(error)
      }
    }
  }

  function receive(text) {
    try {
      const response = JSON.parse(text)
      if (response?.jsonrpc === '2.0' && response.method === 'live.changed')
        return changed(response.params)
      const item = pending.get((Array.isArray(response) ? response[0] : response)?.id)
      if (!item) throw unavailable('live.invalidResponse')
      item.resolve(response)
    } catch (error) {
      close(error)
    }
  }

  async function request(message, onReply) {
    controller.signal.throwIfAborted()
    const payload = JSON.stringify(message)
    const ids = identifiers(message)
    const batch = Array.isArray(message) && message.length > 0
    // Several invalid batch entries may share null, but real request IDs must be unique.
    const explicit = ids.filter((id) => id !== null)
    if (new Set(explicit).size !== explicit.length || ids.some((id) => pending.has(id)))
      throw unavailable('live.duplicateId')
    if (kind === 'http') {
      for (const id of ids) pending.set(id, { fail: () => {} })
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { authorization, 'content-type': 'application/json' },
          body: payload,
          redirect: 'error',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]),
        })
        if (!res.ok)
          throw unavailable(
            res.status === 403
              ? 'live.unauthorized'
              : res.status === 413
                ? 'live.messageTooLarge'
                : undefined,
          )
        const response = checkReply(res.status === 204 ? undefined : await res.json(), ids, batch)
        onReply?.(response)
        return response
      } finally {
        for (const id of ids) pending.delete(id)
      }
    }
    if (!ids.length) {
      await send(payload)
      return
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => close(unavailable('live.timeout')), timeout)
      function clear() {
        clearTimeout(timer)
        for (const id of ids) pending.delete(id)
      }
      const item = {
        resolve(response) {
          checkReply(response, ids, batch)
          onReply?.(response)
          clear()
          resolve(response)
        },
        fail(error) {
          clear()
          reject(error)
        },
      }
      for (const id of ids) pending.set(id, item)
      send(payload).catch(close)
    })
  }

  async function call(method, params = {}) {
    return result(await request({ jsonrpc: '2.0', id: ++sequence, method, params }))
  }

  async function subscribe(params, update) {
    const stream = new AbortController()
    const response = await request(
      { jsonrpc: '2.0', id: ++sequence, method: 'live.subscribe', params },
      (reply) => {
        if (reply?.error) return
        const data = result(reply)
        subscriptions.set(data.subscriptionId, { update, cursor: data.cursor })
      },
    )
    const data = result(response)
    const { subscriptionId } = data
    async function unsubscribe() {
      if (!subscriptions.delete(subscriptionId)) return
      try {
        await call('live.unsubscribe', { target: params.target, subscriptionId })
      } finally {
        stream.abort()
      }
    }
    if (kind === 'http') {
      const timer = setTimeout(() => stream.abort(), timeout)
      try {
        const res = await fetch(url + '/events', {
          headers: { authorization, 'live-subscription': subscriptionId },
          redirect: 'error',
          signal: AbortSignal.any([controller.signal, stream.signal]),
        })
        if (!res.ok) throw unavailable()
        void (async () => {
          for await (const line of lines(res.body)) {
            if (line.startsWith('data: ')) receive(line.slice(6))
          }
          if (subscriptions.has(subscriptionId)) throw unavailable()
        })().catch((error) => {
          if (subscriptions.delete(subscriptionId)) onError?.(error)
        })
      } catch (error) {
        subscriptions.delete(subscriptionId)
        stream.abort()
        throw error
      } finally {
        clearTimeout(timer)
      }
    }
    return { ...data, unsubscribe }
  }

  signal?.throwIfAborted()
  signal?.addEventListener('abort', close, { once: true })
  try {
    if (kind === 'ws') {
      const ws = new WebSocket('ws://' + authority + '/bridge/live')
      dispose = () => ws.close()
      ws.addEventListener('message', (event) => receive(event.data))
      ws.addEventListener('error', close)
      ws.addEventListener('close', close)
      send = async (text) => ws.send(text)
      await once(ws, 'open', {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]),
      })
    }
    if (kind === 'unix' || kind === 'stdio') {
      if (kind === 'unix') {
        const path = await socketPath(file, project)
        controller.signal.throwIfAborted()
        input = output = createConnection(path)
        dispose = () => input.destroy()
        await once(input, 'connect', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]),
        })
      } else {
        if (!input && !output) ({ input, output } = pipes())
        if (!input?.readable || !output?.writable) throw unavailable()
        dispose = () => {
          input.destroy()
          output.end()
        }
      }
      output.on('error', close)
      send = (text) => writeLine(output, text)
      void (async () => {
        for await (const text of lines(input)) receive(text)
        close()
      })().catch(close)
    }
    if (kind === 'ws' || kind === 'unix') {
      const response = result(
        await request({
          jsonrpc: '2.0',
          id: 'attach',
          method: 'live.attach',
          params: { token: config.token },
        }),
      )
      if (!response.attached || response.session !== config.session)
        throw unavailable('live.unauthorized')
    }
    return { kind, request, call, batch: request, subscribe, close }
  } catch (error) {
    close()
    throw error
  }
}
