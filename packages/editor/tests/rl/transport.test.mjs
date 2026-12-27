// P2/P5 use the real HTTP, WebSocket, registry and reader worker. No model or trainer is started.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { request } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { page, serve } from '../../scripts/rl/server.mjs'

const artifacts = resolve(import.meta.dirname, '../../../../artifacts')
const source = process.env.RL_EXAMPLE || join(artifacts, 'spellimals-learning/03')
const fixture = {
  skip: !existsSync(join(source, 'run/records.ndjson')) && 'Set RL_EXAMPLE to a completed smoke run.',
}
const temp = () => {
  const parent = join(artifacts, 'rl-editor-03')
  mkdirSync(parent, { recursive: true })
  return mkdtempSync(join(parent, 'transport-'))
}
const start = { commandId: 'one', op: 'start', preset: 'spellimals-smoke', expectedRevision: 0 }
const subscribe = {
  type: 'subscribe',
  major: 1,
  minMinor: 0,
  maxMinor: 0,
  required: ['history', 'liveSummary'],
}

function http(
  service,
  path,
  status,
  { session, body, headers = {}, method = body ? 'POST' : 'GET' } = {},
) {
  return new Promise((resolve, reject) => {
    const requestHeaders = {
      origin: service.origin,
      ...(session && { cookie: session.cookie, 'x-rl-csrf': session.csrf }),
      'Content-Type': 'application/json',
      ...headers,
    }
    const req = request(
      service.origin + '/rl/v1' + path,
      { method, headers: requestHeaders },
      async (res) => {
        try {
          const chunks = []
          for await (const chunk of res) chunks.push(chunk)
          const bytes = Buffer.concat(chunks)
          assert(bytes.length <= 1048576)
          assert.equal(res.statusCode, status, method + ' ' + path.split('?')[0])
          const data = JSON.parse(bytes)
          resolve({ data, headers: res.headers })
        } catch (error) {
          reject(error)
        }
      },
    )
    req.on('error', reject)
    req.end(body ? JSON.stringify(body) : undefined)
  })
}

async function login(service) {
  const { headers, data } = await http(service, '/session', 200)
  const cookie = headers['set-cookie'][0]
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /SameSite=Strict/)
  assert.equal(data.owner, false)
  return { cookie: cookie.split(';')[0], csrf: data.csrf }
}
async function until(get, condition, ms = 25000) {
  const end = Date.now() + ms
  do {
    const result = await get()
    if (condition(result)) return result
    await wait(40)
  } while (Date.now() < end)
  throw Error('timed out waiting for a reader revision')
}

function connect(service, session, origin = service.origin) {
  return new WebSocket(service.origin.replace('http:', 'ws:') + '/rl/v1/summary', {
    origin,
    headers: session ? { cookie: session.cookie } : {},
    handshakeTimeout: 3000,
  })
}
const ack = ({ seq, epoch }) => JSON.stringify({ type: 'ack', epoch, seq })

async function watcher(service, session, auto) {
  const ws = connect(service, session)
  const frames = []
  ws.on('message', (raw) => {
    const data = JSON.parse(raw)
    frames.push({ data, bytes: raw.length, at: performance.now() })
    if (auto) ws.send(ack(data))
  })
  await once(ws, 'open')
  ws.send(JSON.stringify(subscribe))
  const first = await until(() => frames[0]?.data, Boolean)
  return { ws, frames, first }
}

test('P2-B · pagination bounds count and encoded bytes, always advances or rejects', () => {
  const rows = Array.from({ length: 260 }, (_, i) => i)
  assert.deepEqual(page(rows).items, rows.slice(0, 32))
  assert.equal(page(rows, 0, 128).next, 128)
  assert.equal(page(rows, 256, 128).next, null)
  assert.equal(page(rows, 260).items.length, 0)
  for (const [offset, limit] of [
    [-1, 1],
    [261, 1],
    [0, 0],
    [0, 129],
    [0.5, 1],
    [0, NaN],
  ])
    assert.throws(() => page(rows, offset, limit), { status: 400 })
  const large = Array(5).fill('한'.repeat(115000))
  const first = page(large)
  assert.equal(first.next, 3)
  assert(Buffer.byteLength(JSON.stringify(first)) <= 1048576)
  assert.deepEqual(first.items.concat(page(large, first.next).items), large)
  assert.throws(() => page(['한'.repeat(350000)]), { status: 413 })
})

test('P5-A · reject missing credentials, wrong hosts and origins, stale or unregistered commands', async (t) => {
  const service = await serve({ base: temp() })
  t.after(() => service.close())
  await http(service, '/runs', 403)
  for (const headers of [
    { host: 'localhost:9999' },
    { origin: 'https://invalid.example' },
    { 'sec-fetch-site': 'cross-site' },
  ])
    await http(service, '/session', 403, { headers })
  const owner = await login(service),
    guest = await login(service)
  const claim = { code: service.code }
  await http(service, '/claim', 403, { session: owner, body: { code: 'incorrect' } })
  await http(service, '/claim', 403, {
    session: owner,
    body: claim,
    headers: { 'x-rl-csrf': guest.csrf },
  })
  await http(service, '/claim', 200, { session: owner, body: claim })
  await http(service, '/claim', 403, { session: guest, body: claim })
  await http(service, '/commands', 403, { session: guest, body: start })
  for (const headers of [
    { origin: 'https://invalid.example' },
    { host: 'localhost:9999' },
    { 'x-rl-csrf': guest.csrf },
  ])
    await http(service, '/commands', 403, { session: owner, body: start, headers })
  for (const body of [
    { ...start, preset: 'unsupported' },
    { ...start, path: '/tmp' },
    { ...start, command: 'run' },
    { ...start, op: 'reset' },
    { ...start, slot: 'A' },
  ])
    await http(service, '/commands', 400, { session: owner, body })
  await http(service, '/commands', 409, { session: owner, body: { ...start, expectedRevision: 99 } })
  await http(service, '/commands', 413, {
    session: owner,
    body: { ...start, commandId: 'x'.repeat(8192) },
  })
  await http(service, '/commands', 403, {
    session: owner,
    body: { commandId: 'unknown', op: 'stop', runId: 'other', attemptId: 'wrong', expectedRevision: 0 },
  })
  assert.deepEqual((await http(service, '/runs', 200, { session: owner })).data, {
    revision: 0,
    runs: [],
  })
  assert.equal(service.runs.busy, false)
  for (const ws of [() => connect(service), () => connect(service, guest, 'https://invalid.example')])
    await assert.rejects(once(ws(), 'open'))
  for (const patch of [{ major: 2 }, { required: ['control'] }]) {
    const ws = connect(service, guest)
    await once(ws, 'open')
    ws.send(JSON.stringify({ ...subscribe, ...patch }))
    assert.equal((await once(ws, 'close'))[0], 1008)
  }
})

test(
  'P2-A/B/C · grow an attached CLI log, coalesce one slow tab, recover by page and fence rotated files',
  fixture,
  async (t) => {
    const base = temp(),
      folder = join(base, 'copy'),
      log = join(folder, 'run/records.ndjson')
    mkdirSync(join(folder, 'run'), { recursive: true })
    mkdirSync(join(folder, 'spec'))
    for (const path of ['inputs.json', 'spec/space.json', 'spec/spec.json'])
      copyFileSync(join(source, path), join(folder, path))
    const original = readFileSync(join(source, 'run/records.ndjson'), 'utf8')
    const rows = original.trimEnd().split('\n')
    assert.equal(rows.length, 84)
    const id = JSON.parse(readFileSync(join(folder, 'inputs.json'))).id
    const name = '/runs/' + id
    const slice = (a, b) => rows.slice(a, b).join('\n') + '\n'
    writeFileSync(log, slice(0, 4))
    const service = await serve({ base, attach: [folder] })
    t.after(() => service.close())
    const session = await login(service)
    const get = async (path, status = 200) => (await http(service, path, status, { session })).data
    const read = () => get(name)
    const url = (r, part) => name + '/' + part + '?attempt=' + r.attemptId + '&version=' + r.version
    const noSecrets = (data) => {
      const raw = JSON.stringify(data)
      for (const sensitive of [
        JSON.parse(rows[0]).session,
        base,
        service.code,
        session.csrf,
        session.cookie.split('=')[1],
        '"credential":',
        '"address":',
        '"session":',
      ])
        assert(!raw.includes(sensitive), 'private field leaked')
    }
    const initial = await until(read, (r) => r.version > 0 && r.slots.length === 4)
    assert.equal(initial.canControl, false)
    assert.equal(initial.phase, 'attached')
    assert.deepEqual(new Set(initial.slots.map((s) => s.worker)), new Set([0, 1]))
    const firstPage = await get(url(initial, 'rows'))
    assert.equal(firstPage.total, 4)
    const owner = await login(service)
    await http(service, '/claim', 200, { session: owner, body: { code: service.code } })
    await http(service, '/commands', 403, {
      session: owner,
      body: {
        op: 'pause',
        commandId: 'p',
        runId: id,
        attemptId: initial.attemptId,
        expectedRevision: 0,
      },
    })
    const fast = await watcher(service, session, true)
    const slow = await watcher(service, session, false)
    const split = Math.floor(rows[4].length / 2)
    appendFileSync(log, rows[4].slice(0, split))
    const half = await until(read, (r) => r.version > initial.version)
    assert.equal(half.steps, 0)
    appendFileSync(log, rows[4].slice(split) + '\n' + slice(5, 8))
    const early = await until(read, (r) => r.steps === 4)
    const prefix = await get(url(early, 'rows'))
    const a = prefix.items.find((r) => r.slot === 'A' && r.decision === 1)
    assert.equal(a.before.point.mask[a.event.action], true)
    for (const offset of [8, 12, 16]) {
      appendFileSync(log, slice(offset, offset + 4))
      await until(read, (r) => r.steps === offset)
    }
    await until(
      () => fast.frames.at(-1).data.runs[0].steps,
      (n) => n === 16,
    )
    await wait(Math.max(0, 1000 - (performance.now() - slow.frames[0].at)))
    assert.equal(slow.frames.length, 1)
    slow.ws.send(ack(slow.first))
    const updated = await until(() => slow.frames[1]?.data, Boolean)
    assert(updated.skipped > 0 && updated.seq > slow.first.seq + 1)
    assert.equal(updated.runs[0].steps, 16)
    assert.equal(service.stats.peakPending, 1)
    assert(service.stats.coalesced > 0 && service.stats.peakBytes <= 32768)
    for (const { data, bytes } of [...fast.frames, ...slow.frames]) {
      noSecrets(data)
      assert(bytes <= 32768)
      assert.doesNotMatch(JSON.stringify(data), /"(?:observation|log|mask|input)":/)
    }
    assert(fast.frames.length >= 3)
    slow.ws.close()
    fast.ws.close()
    appendFileSync(log, slice(20, 84))
    const full = await until(read, (r) => r.steps === 64)
    assert.equal(full.generation, initial.generation)
    const replay = await watcher(service, session, false)
    assert.notEqual(replay.first.epoch, slow.first.epoch)
    assert.equal(replay.first.instance, slow.first.instance)
    assert.equal(replay.first.runs[0].steps, 64)
    replay.ws.send(ack(slow.first))
    assert.equal((await once(replay.ws, 'close'))[0], 1008)

    await get(url(initial, 'rows'), 410)
    await get(url({ ...full, attemptId: 'different' }, 'rows'), 409)
    await get(url({ ...full, version: full.version + 99 }, 'rows'), 409)
    const list = url(full, 'rows')
    await get(list + '&limit=129', 400)
    await get(list + '&offset=-1', 400)
    const all = []
    for (let offset = 0; offset !== null;) {
      const result = await get(list + '&offset=' + offset)
      assert.equal(result.total, 84)
      if (!offset) assert.equal(result.next, 32)
      all.push(...result.items)
      noSecrets(result)
      offset = result.next
    }
    assert.equal(new Set(all.map((r) => r.key)).size, 84)
    assert.deepEqual(all.slice(0, 8), prefix.items)
    const wide = await get(list + '&limit=128')
    assert.deepEqual(wide.items, all.slice(0, wide.items.length))
    const detail = url(full, 'detail') + '&key=' + encodeURIComponent(a.key)
    const answer = await get(detail)
    assert.deepEqual(answer.row, a)
    noSecrets(answer)
    const info = await get(url(full, 'report'))
    noSecrets(info)
    assert.equal(info.counts.steps, 64)
    await get(url(full, 'detail') + '&key=missing', 404)
    assert.equal((await get(url(full, 'events'))).total, 0)

    // Removing A's first decision makes its next previous invalid. Never attach a different generation.
    renameSync(log, log + '.saved')
    writeFileSync(
      log,
      rows
        .filter((line) => {
          const { token: t } = JSON.parse(line)
          return !(t.slot === 'A' && t.generation === 1 && t.decision === 1)
        })
        .join('\n') + '\n',
    )
    const damaged = await until(read, (r) => r.generation > full.generation)
    await get(detail, 410)
    await get(url(damaged, 'detail') + '&key=' + encodeURIComponent(a.key), 404)
    const broken = await get(url(damaged, 'report'))
    assert(broken.issues.some((issue) => JSON.stringify(issue).includes('previous')))
    assert(broken.counts.steps < 64)
    renameSync(log, log + '.damaged')
    const absent = await until(read, (r) => r.generation > damaged.generation && r.steps === 0)
    assert.equal((await get(url(absent, 'rows'))).total, 0)
    renameSync(log + '.saved', log)
    const restored = await until(read, (r) => r.steps === 64 && r.version > absent.version)
    const latest = await get(url(restored, 'rows'))
    assert.notEqual(latest.items.find((r) => r.slot === 'A' && r.decision === 1).key, a.key)
    assert.equal(readFileSync(log, 'utf8'), original)
    const meta = join(folder, 'inputs.json')
    renameSync(meta, meta + '.saved')
    const orphaned = await until(read, (r) => r.generation > restored.generation && r.steps === 0)
    await get(url(restored, 'rows'), 410)
    renameSync(meta + '.saved', meta)
    const again = await until(read, (r) => r.version > orphaned.version && r.steps === 64)
    const valid = readFileSync(meta)
    writeFileSync(meta, '{')
    const corrupt = await until(read, (r) => r.generation > again.generation && r.steps === 0)
    assert.equal(corrupt.version, 0)
    await get(url(again, 'rows'), 410)
    writeFileSync(meta, valid)
    await until(read, (r) => r.version > again.version && r.steps === 64)
  },
)
