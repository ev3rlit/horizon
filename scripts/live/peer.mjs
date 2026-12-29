import { parseLiveJSON } from 'everlight-engine/live'
import { randomUUID } from 'node:crypto'
import { timeout, unavailable } from './descriptor.mjs'

/** Only the latest unsent observation is retained per subscription. Responses never enter this queue. */
export function openPeer(host, kind, token, disconnect) {
  const callbacks = new Set()
  const subscriptions = new Map()
  let closed = false

  function subscription(id) {
    if (!subscriptions.has(id)) subscriptions.set(id, { id })
    return subscriptions.get(id)
  }

  function release(id) {
    const item = subscriptions.get(id)
    if (!item) return
    subscriptions.delete(id)
    clearTimeout(item.timer)
    host.streams.delete(id)
    item.release?.()
    if (kind === 'http' && !subscriptions.size) close()
  }

  function close() {
    if (closed) return
    closed = true
    host.peers.delete(peer)
    for (const id of subscriptions.keys()) {
      const callback = subscriptions.get(id).cleanup
      release(id)
      callback?.()
    }
    for (const callback of callbacks) callback()
    callbacks.clear()
    disconnect()
  }

  function drop(id) {
    const callback = subscriptions.get(id)?.cleanup
    release(id)
    callback?.()
  }

  async function flush(item) {
    if (!item.write || item.busy || closed) return
    item.busy = true
    try {
      while (item.latest && subscriptions.has(item.id)) {
        if (!host.authorize(token)) return close()
        const next = item.latest
        item.latest = undefined
        await item.write(JSON.stringify(next))
      }
    } catch {
      if (kind === 'http') drop(item.id)
      else close()
    } finally {
      item.busy = false
    }
  }

  function ready(id, write) {
    const item = subscription(id)
    if (kind === 'http') {
      item.timer = setTimeout(() => drop(id), timeout).unref()
      host.streams.set(id, {
        token,
        attach(sink, release) {
          host.streams.delete(id)
          clearTimeout(item.timer)
          item.write = sink
          item.release = release
          void flush(item)
          return () => drop(id)
        },
      })
    } else {
      item.write = write
      void flush(item)
    }
  }
  const peer = {
    id: randomUUID(),
    kind,
    token,
    close,
    release,
    onClose(callback, id) {
      if (closed) callback()
      else if (id) subscription(id).cleanup = callback
      else callbacks.add(callback)
    },
    send(notification) {
      if (closed) return
      const item = subscription(notification.params.subscriptionId)
      item.latest = notification
      void flush(item)
    },
    async receive(text, write, mark) {
      if (closed || !host.authorize(token)) return close()
      const reply = await host.dispatch(text, token, mark ? { ...peer, mark } : peer)
      if (closed || !host.authorize(token)) return close()
      if (reply !== undefined || kind === 'http')
        await write(reply === undefined ? undefined : JSON.stringify(reply))
      if (closed) return
      for (const { result } of Array.isArray(reply) ? reply : reply ? [reply] : []) {
        if (
          result?.subscriptionId &&
          result.snapshot !== undefined &&
          subscriptions.has(result.subscriptionId)
        )
          ready(result.subscriptionId, write)
      }
      if (kind === 'http' && !subscriptions.size) close()
    },
  }
  host.peers.add(peer)
  return peer
}

// WS / Unix authenticate once per connection before any call reaches the dispatcher.
export function channel(host, kind, { write, disconnect, origin }) {
  let closed = false
  let peer
  function close() {
    if (closed) return
    closed = true
    host.channels.delete(close)
    clearTimeout(timer)
    peer?.close()
    disconnect()
  }
  const timer = setTimeout(close, timeout).unref()
  host.channels.add(close)
  if (kind === 'stdio') {
    clearTimeout(timer)
    peer = openPeer(host, kind, host.token, close)
  }
  return {
    close,
    async receive(text, mark) {
      if (closed) return
      if (peer) return peer.receive(text, write, mark)
      let value
      try {
        value = parseLiveJSON(text)
      } catch {
        throw unavailable('live.unauthorized')
      }
      if (
        value?.jsonrpc !== '2.0' ||
        value.method !== 'live.attach' ||
        !(Number.isSafeInteger(value.id) || typeof value.id === 'string') ||
        typeof value.params?.token !== 'string' ||
        Object.keys(value.params).length !== 1 ||
        Object.keys(value).length !== 4
      )
        throw unavailable('live.unauthorized')
      const token = origin ? host.redeem(value.params.token, origin) : value.params.token
      if (!token || !host.authorize(token)) throw unavailable('live.unauthorized')
      clearTimeout(timer)
      peer = openPeer(host, kind, token, close)
      if (origin) peer.onClose(() => host.onDisconnect(token))
      await write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: value.id,
          result: { attached: true, session: host.session },
        }),
      )
    },
  }
}
