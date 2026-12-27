const { picker } = require('./rl-records.cjs')
// The launcher, never renderer content, chooses the one loopback manager.
function bridge(select, notify, port = process.env.EVERLIGHT_RL_PORT) {
  const files = picker(select)
  const origin = /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535 ? 'http://127.0.0.1:' + port : null
  let cookie = '',
    socket,
    disposed = false
  function close() {
    socket?.removeAllListeners('message')
    socket?.removeAllListeners('close')
    socket?.close()
    socket = undefined
  }
  async function run(cmd) {
    if (disposed) throw Error('닫힌 창입니다.')
    if (['open', 'readRange', 'close'].includes(cmd.kind)) return files.run(cmd)
    if (!origin) return
    const headers = { origin, cookie }
    if (cmd.kind === 'stream' && cookie) {
      close()
      const WS = require('ws')
      const ws = (socket = new WS(origin.replace('http:', 'ws:') + '/rl/v1/summary', {
        headers,
        maxPayload: 32768,
        perMessageDeflate: false,
      }))
      ws.on('open', () =>
        ws.send(
          JSON.stringify({
            type: 'subscribe',
            major: 1,
            minMinor: 0,
            maxMinor: 0,
            required: ['history'],
          }),
        ),
      )
      ws.on('message', (data) => {
        if (ws === socket) notify(JSON.parse(data.toString()))
      })
      ws.on('error', () => ws.terminate())
      ws.on('close', () => {
        if (ws === socket) notify(null)
      })
      return
    }
    if (cmd.kind === 'ack') {
      if (socket?.readyState === 1)
        socket.send(JSON.stringify({ type: 'ack', epoch: cmd.epoch, seq: cmd.seq }))
      return
    }
    if (cmd.kind === 'disconnect') return close()
    if (
      cmd.kind !== 'request' ||
      typeof cmd.path !== 'string' ||
      !/^\/(?:session|claim|advice|commands(?:\/[a-z0-9-]+)?|runs(?:\/[a-z0-9-]+(?:\/(?:report|rows|detail|events))?)?)(?:\?[a-zA-Z0-9=&_.%-]+)?$/.test(
        cmd.path,
      ) ||
      cmd.path.length > 2048
    )
      throw Error('잘못된 요청입니다.')
    const body = cmd.body === undefined ? undefined : JSON.stringify(cmd.body)
    if (body && Buffer.byteLength(body) > 8192) throw Error('요청이 너무 큽니다.')
    const res = await fetch(origin + '/rl/v1' + cmd.path, {
      method: body ? 'POST' : 'GET',
      headers: { ...headers, 'content-type': 'application/json', 'x-rl-csrf': cmd.csrf ?? '' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    if (cmd.path === '/session' && res.headers.has('set-cookie'))
      cookie = res.headers.get('set-cookie').split(';')[0]
    if (!res.headers.has('content-length') || Number(res.headers.get('content-length')) > 1048576)
      throw Error('잘못된 응답입니다.')
    return { status: res.status, value: await res.json() }
  }
  return {
    run,
    dispose() {
      disposed = true
      close()
      files.clear()
      cookie = ''
    },
  }
}
module.exports = { bridge }
