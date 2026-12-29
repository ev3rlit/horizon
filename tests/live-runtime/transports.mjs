import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { lstat, readFile, writeFile, unlink, symlink, rmdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createConnection } from 'node:net'
import { WebSocket as RawSocket } from 'ws'
import { openSession } from '../../packages/engine/src/live/session.ts'
import { bindLive, connectLive, readLive } from '../../scripts/live/index.mjs'
import { lines } from '../../scripts/live/lines.mjs'
import { transports, limit } from '../../scripts/live/descriptor.mjs'

const target = { kind: 'game', id: 'arena', generation: 1 }
const observe = { target }
const change = (sequence) => ({
  target,
  baseRevision: sequence - 1,
  changeId: { writer: 'rule', sequence },
  patch: [{ op: 'replace', path: '/value', value: sequence }],
})
const rpc = (id, method = 'live.observe', params = observe) => ({ jsonrpc: '2.0', id, method, params })
const origin = 'http://127.0.0.1:4173'
const token = 'live-rule'
function fixture() {
  let revision = 0
  const session = openSession({ session: 'transport-test' })
  session.grant(token, { writer: 'rule', permissions: ['read', 'edit'] })
  session.grant('reader', { permissions: ['read'] })
  session.register({
    kind: 'game',
    id: 'arena',
    observe: () => ({ revision }),
    apply(params) {
      assert.equal(params.patch[0].value, revision + 1)
      revision++
      return { changed: ['/value'] }
    },
  })
  return session
}
async function bind(session, listen, extra = {}) {
  return bindLive({
    listen,
    session: 'transport-test',
    token,
    authorize: session.authorize,
    dispatch: session.dispatch,
    origins: [origin],
    ...extra,
  })
}
async function server() {
  const session = fixture()
  const host = await bind(session, transports, {
    async dispatch(text, ...rest) {
      const reply = await session.dispatch(text, ...rest)
      if (reply?.id?.startsWith?.('lost-')) {
        // This fault occurs after the real commit and before framing the final response.
        process.send({ lost: reply.id, revision: reply.result.revision })
        return
      }
      return Array.isArray(reply) ? reply.reverse() : reply
    },
  })
  process.send({ file: host.file })
  process.on('disconnect', async () => {
    await host.close()
    session.close()
  })
}
async function until(condition) {
  for (let i = 0; i < 150; i++) {
    if (await condition()) return
    await delay(10)
  }
  assert.fail('No expected observation within 1.5s')
}

if (process.argv[2] === 'serve') await server()
else {
  test(
    'LR01/02/03 · same owner over all four adapters, four same and twelve switched retries',
    { timeout: 30_000 },
    async (t) => {
      const child = spawn(process.execPath, ['--import', 'tsx', import.meta.filename, 'serve'], {
        stdio: ['pipe', 'pipe', 'inherit', 'ipc'],
      })
      const clients = new Map()
      const exited = once(child, 'exit')
      t.after(async () => {
        for (const client of clients.values()) client.close()
        if (child.connected) child.disconnect()
        await exited
      })
      const [{ file }] = await Promise.race([once(child, 'message'), exited])
      const notices = new Map()
      const watches = []
      for (const kind of transports) {
        const client = await connectLive(file, kind, { input: child.stdout, output: child.stdin })
        clients.set(kind, client)
        const observed = await client.call('live.observe', observe)
        assert.deepEqual(observed.target, target)
        assert.equal(observed.nextSequence, 1)
        const mixed = await client.batch([
          rpc('한글\n😀'),
          rpc(2, 'live.unknown'),
          rpc(undefined, 'live.apply', change(1)),
        ])
        assert.equal(mixed.length, 2)
        assert.equal(mixed[0].id, 2)
        assert.equal(mixed[0].error.code, -32601)
        assert.equal(mixed[1].id, '한글\n😀')
        assert.equal(mixed[1].result.revision, 0)
        assert.equal((await client.batch([])).error.code, -32600)
        const malformed = await client.batch([null, 1, rpc('ok')])
        assert.equal(malformed[0].id, 'ok')
        assert.deepEqual(
          malformed.slice(1).map((item) => item.error.code),
          [-32600, -32600],
        )
        assert.equal(
          await client.batch([rpc(undefined), rpc(undefined, 'live.apply', change(1))]),
          undefined,
        )
        const watch = await client.subscribe(observe, (value) => notices.set(kind, value))
        assert.equal(watch.cursor, 0)
        watches.push(watch)
      }
      let sequence = 0
      for (const from of clients.values())
        for (const to of clients.values()) {
          const params = change(++sequence)
          const lost = 'lost-' + sequence
          const ready = once(child, 'message')
          void from.request(rpc(lost, 'live.apply', params)).catch(() => {})
          assert.deepEqual((await ready)[0], { lost, revision: sequence })
          const receipt = await to.call('live.query', { target, receipt: params.changeId })
          assert.equal(receipt.status, 'applied')
          const retry = await to.request(rpc('new-' + sequence, 'live.apply', params))
          assert.deepEqual(retry.result, receipt)
          assert.equal(retry.result.revision, sequence)
          await assert.rejects(
            to.call('live.apply', { ...params, baseRevision: sequence }),
            (e) => e.data.code === 'live.conflict',
          )
          assert.equal((await to.call('live.observe', observe)).nextSequence, sequence + 1)
        }
      assert.equal(sequence, 16)
      await until(() => transports.every((k) => notices.get(k)?.snapshot.revision === 16))
      for (const watch of watches) await watch.unsubscribe()
      for (let i = 17; i <= 257; i++) {
        const result = await clients.get(transports[i % 4]).call('live.apply', change(i))
        assert.equal(result.revision, i)
      }
      assert.equal((await clients.get('http').call('live.apply', change(1))).status, 'expired')
      clients.get('stdio').close()
      assert.equal((await clients.get('unix').call('live.observe', observe)).revision, 257)
    },
  )

  test('LR02 · grant isolation, SSE subscription handoff, explicit revoke and shutdown', async (t) => {
    const session = fixture()
    const host = await bind(session, ['http', 'ws', 'unix'])
    t.after(async () => {
      await host.close()
      session.close()
    })
    const { endpoints } = host.config
    const url = 'http://127.0.0.1:' + endpoints.http + '/api/live'
    const client = await connectLive(host.file)
    t.after(() => client.close())
    const readerFile = await host.descriptor('reader')
    const reader = await connectLive(readerFile, 'ws')
    t.after(() => reader.close())
    await assert.rejects(reader.call('live.apply', change(1)), (e) => e.data.code === 'live.denied')
    const watch = await client.call('live.subscribe', observe)
    const headers = { authorization: 'Bearer reader', 'live-subscription': watch.subscriptionId }
    assert.equal((await fetch(url + '/events', { headers })).status, 403)
    await client.call('live.apply', change(1))
    headers.authorization = 'Bearer ' + token
    const stream = await fetch(url + '/events', { headers })
    const first = (await stream.body.getReader().read()).value
    assert.equal(JSON.parse(new TextDecoder().decode(first).slice(6)).params.snapshot.revision, 1)
    assert.equal((await fetch(url + '/events', { headers })).status, 403)
    await client.call('live.unsubscribe', { target, subscriptionId: watch.subscriptionId })
    const other = await reader.subscribe({ ...observe, cursor: 0 }, () => assert.fail())
    assert.equal(other.reset, true)
    assert.equal(other.snapshot.revision, 1)
    session.revoke('reader')
    host.revoke('reader')
    await assert.rejects(reader.call('live.observe', observe))
    assert.equal(session.inspect().subscriptions, 0)
    await host.close()
    await assert.rejects(lstat(dirname(host.file)), { code: 'ENOENT' })
    assert.equal(session.inspect().owners, 1)
  })
  test(
    'LR01 · real adapter boundaries, UTF-8 framing, unauthorized calls and 8 MiB cutoff',
    { timeout: 30_000 },
    async (t) => {
      const session = fixture()
      const diagnostics = []
      const host = await bind(session, ['http', 'ws', 'unix'], {
        report: (...args) => diagnostics.push(args),
      })
      t.after(async () => {
        await host.close()
        session.close()
      })
      const url = 'http://127.0.0.1:' + host.config.endpoints.http + '/api/live'
      const endpoint = 'ws://127.0.0.1:' + host.config.endpoints.ws + '/bridge/live'
      const attachment = JSON.stringify(rpc('attach', 'live.attach', { token }))
      const id = '한글\n🤖'
      const message = JSON.stringify(rpc(id))
      const full = message.padEnd(limit - (Buffer.byteLength(message) - message.length), ' ')
      const excessive = full + ' '
      const attack = JSON.stringify(rpc(99, 'live.apply', change(1)))
      const post = (body, headers = {}) =>
        fetch(url, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers },
          body,
        })
      assert.equal((await post(attack, { Authorization: 'Bearer bad' })).status, 403)
      assert.equal((await post(attack, { Origin: 'https://example.org' })).status, 403)
      assert.equal((await post(attack, { 'Content-Type': 'text/plain' })).status, 415)
      assert.equal((await (await post(full)).json()).id, id)
      assert.equal((await post(excessive)).status, 413)
      assert.equal((await post(JSON.stringify(rpc(undefined)))).status, 204)
      const invalid = new RawSocket(endpoint, { origin: 'https://example.org' })
      await once(invalid, 'error')
      const rejected = new RawSocket(endpoint)
      await once(rejected, 'open')
      rejected.send(attack)
      await once(rejected, 'close')
      const ws = new RawSocket(endpoint)
      await once(ws, 'open')
      ws.send(attachment)
      assert.equal(JSON.parse((await once(ws, 'message'))[0]).result.attached, true)
      const bytes = Buffer.from(full)
      const divide = bytes.indexOf('한') + 1
      ws.send(bytes.subarray(0, divide), { fin: false, binary: false })
      ws.send(bytes.subarray(divide), { fin: true, binary: false })
      assert.equal(JSON.parse((await once(ws, 'message'))[0]).id, id)
      ws.send(excessive)
      assert.equal((await once(ws, 'close'))[0], 1009)
      const wsBinary = new RawSocket(endpoint)
      await once(wsBinary, 'open')
      wsBinary.send(Buffer.from(attachment))
      assert.equal((await once(wsBinary, 'close'))[0], 1003)
      const path = join(dirname(host.file), 'rpc.sock')
      const unix = createConnection(path)
      const replies = lines(unix)
      unix.write(attachment + '\n')
      assert.equal(JSON.parse((await replies.next()).value).result.attached, true)
      unix.write(bytes.subarray(0, divide))
      await delay(5)
      unix.write(bytes.subarray(divide))
      unix.write('\r')
      unix.write('\nnot json\n' + message + '\n')
      assert.equal(JSON.parse((await replies.next()).value).id, id)
      assert.equal(JSON.parse((await replies.next()).value).error.code, -32700)
      assert.equal(JSON.parse((await replies.next()).value).id, id)
      unix.end(attack)
      assert.equal((await replies.next()).done, true)
      const oversized = createConnection(path)
      const ended = once(oversized, 'close')
      oversized.write(attachment + '\n')
      await once(oversized, 'data')
      oversized.write(excessive + '\n')
      await ended
      assert(diagnostics.some(([kind, code]) => kind === 'unix' && code === 'live.messageTooLarge'))
      assert.equal((await (await post(message)).json()).result.revision, 0)
    },
  )

  test('LR02 · scoped one-time browser tickets and invalid attachments cannot reach a domain', async (t) => {
    const session = fixture()
    let calls = 0
    const host = await bind(session, ['ws'], {
      dispatch: (...args) => {
        calls++
        return session.dispatch(...args)
      },
      report: () => {},
      onDisconnect: session.revoke,
    })
    t.after(async () => {
      await host.close()
      session.close()
    })
    const url = 'ws://127.0.0.1:' + host.config.endpoints.ws + '/bridge/live'
    const ticket = host.issueTicket('reader', origin)
    const attach = (token) => JSON.stringify(rpc(1, 'live.attach', { token }))
    for (const text of [
      attach(token),
      attach('reader'),
      JSON.stringify([JSON.parse(attach(ticket))]),
      attach(ticket).replace('"token":', '"token":"invalid","token":'),
    ]) {
      const socket = new RawSocket(url, { origin })
      await once(socket, 'open')
      socket.send(text)
      await once(socket, 'close')
    }
    assert.equal(calls, 0)
    const user = new RawSocket(url, { origin })
    await once(user, 'open')
    user.send(attach(ticket))
    assert.equal(JSON.parse((await once(user, 'message'))[0]).result.attached, true)
    const another = new RawSocket(url, { origin })
    await once(another, 'open')
    another.send(attach(ticket))
    await once(another, 'close')
    user.send(JSON.stringify(rpc(2)))
    assert.equal(JSON.parse((await once(user, 'message'))[0]).result.revision, 0)
    user.close()
    await once(user, 'close')
    await until(() => !session.authorize('reader'))
    assert.equal(calls, 1)
  })

  test('LR02 · restrict descriptors and Unix sockets, leave a replaced socket name untouched', async (t) => {
    const session = fixture()
    const host = await bind(session, ['unix'])
    const dir = dirname(host.file)
    const path = join(dir, 'rpc.sock')
    t.after(async () => {
      await host.close()
      session.close()
    })
    assert.equal((await lstat(host.file)).mode & 0o777, 0o600)
    assert.equal((await lstat(dir)).mode & 0o777, 0o700)
    await assert.rejects(connectLive(host.file, 'http'), { code: 'live.transportUnsupported' })
    await assert.rejects(readLive('../' + host.file), { code: 'live.invalidDescriptor' })
    const file = await host.descriptor('reader')
    for (const endpoints of [
      { unix: '../escape' },
      { unix: '/tmp/test' },
      { unix: 'rpc.sock', http: 'https://example.org' },
      { unix: 'rpc.sock', stdio: 'run' },
    ]) {
      await writeFile(file, JSON.stringify({ ...host.config, endpoints }))
      await assert.rejects(readLive(file), { code: 'live.invalidDescriptor' })
    }
    await unlink(path)
    await symlink('session.json', path)
    await assert.rejects(connectLive(host.file), { code: 'live.invalidDescriptor' })
    await unlink(path)
    await writeFile(path, 'owned by someone else', { flag: 'wx' })
    await host.close()
    assert.equal(await readFile(path, 'utf8'), 'owned by someone else')
    await unlink(path)
    await rmdir(dir)
  })

  test('LR01/12 · stdio EOF drops partial requests and split multibyte lines cross real pipes', async (t) => {
    const child = spawn(process.execPath, ['--import', 'tsx', import.meta.filename, 'serve'], {
      stdio: ['pipe', 'pipe', 'inherit', 'ipc'],
    })
    const exited = once(child, 'exit')
    t.after(async () => {
      if (child.connected) child.disconnect()
      await exited
    })
    const [{ file }] = await Promise.race([once(child, 'message'), exited])
    const http = await connectLive(file, 'http')
    t.after(() => http.close())
    const id = '구독\n😀'
    const line = Buffer.from(JSON.stringify(rpc(id)) + '\r\n')
    const cut = line.indexOf('😀') + 2
    child.stdin.write(line.subarray(0, cut))
    await delay(5)
    child.stdin.write(Buffer.concat([line.subarray(cut), Buffer.from('BAD\n'), line]))
    const replies = lines(child.stdout)
    assert.equal(JSON.parse((await replies.next()).value).id, id)
    assert.equal(JSON.parse((await replies.next()).value).error.code, -32700)
    assert.equal(JSON.parse((await replies.next()).value).id, id)
    child.stdin.end(JSON.stringify(rpc(1, 'live.apply', change(1))))
    assert.equal((await replies.next()).done, true)
    assert.equal((await http.call('live.observe', observe)).revision, 0)
  })
  test('LR09/12 · backpressured pipe retains first and latest snapshots while another caller commits', async (t) => {
    const session = fixture()
    const stdin = new PassThrough()
    const writes = []
    let resume
    const stdout = new Writable({
      highWaterMark: 1,
      write(chunk, encoding, next) {
        writes.push(JSON.parse(chunk))
        if (writes.length === 2) resume = next
        else next()
      },
    })
    const host = await bind(session, ['stdio'], { stdin, stdout })
    t.after(async () => {
      resume?.()
      await host.close()
      session.close()
    })
    stdin.write(JSON.stringify(rpc(1, 'live.subscribe')) + '\n')
    await until(() => writes.length === 1)
    for (let i = 1; i <= 20; i++) {
      const response = await session.dispatch(JSON.stringify(rpc(i, 'live.apply', change(i))), token)
      assert.equal(response.result.revision, i)
    }
    assert.equal(writes.length, 2)
    assert.equal(writes[1].params.cursor, 1)
    resume()
    resume = undefined
    await until(() => writes.length === 3)
    assert.equal(writes[2].params.cursor, 20)
    assert.equal(writes[2].params.snapshot.revision, 20)
    stdout.destroy()
    await until(() => session.inspect().subscriptions === 0)
    assert.equal(session.inspect().owners, 1)
  })

  test('LR01/12 · stdio admits exactly 8 MiB, rejects a larger frame and never commits partial input', async (t) => {
    const child = spawn(process.execPath, ['--import', 'tsx', import.meta.filename, 'serve'], {
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    })
    const exited = once(child, 'exit')
    t.after(async () => {
      if (child.connected) child.disconnect()
      await exited
    })
    const [{ file }] = await Promise.race([once(child, 'message'), exited])
    const http = await connectLive(file, 'http')
    t.after(() => http.close())
    let diagnostics = ''
    child.stderr.on('data', (chunk) => {
      diagnostics += chunk
    })
    child.stdin.on('error', (error) => assert(['EPIPE', 'ECONNRESET'].includes(error.code)))
    const replies = lines(child.stdout)
    child.stdin.write(JSON.stringify(rpc('max')).padEnd(limit, ' ') + '\r\n')
    assert.equal(JSON.parse((await replies.next()).value).id, 'max')
    child.stdin.write(JSON.stringify(rpc(1, 'live.apply', change(1))).padEnd(limit + 1, ' ') + '\n')
    assert.equal((await replies.next()).done, true)
    await until(() => diagnostics.includes('live.messageTooLarge'))
    assert.equal((await http.call('live.observe', observe)).revision, 0)
  })
}
