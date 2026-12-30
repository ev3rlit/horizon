// Run from the repository root with Node 24 after npm run build:core.
// A comparison fixture for the proposal. No renderer or changes to WorldRuntime.
// Pass --measure for a separate warm, headless timing sample after the comparison.
import assert from 'node:assert/strict'
import { cpus, platform, arch } from 'node:os'
import { isMainThread, threadId } from 'node:worker_threads'
import { register } from 'tsx/esm/api'
import { roomWorkers } from 'everlight-engine/hosting/workers'
import { err, issue, ok } from 'everlight-engine/result'

register()
const { Laboratory, firstDifference } =
  await import('../../../examples/multi-world-runtime/lab/laboratory.ts')
const workers = 4
const perRoom = 25
const start = 86
const end = 100
const warmup = 20
const samples = 100
const last = end + warmup + samples
const size = (value) => Buffer.byteLength(JSON.stringify(value))
const deny = () => err(issue('hosting.unsupported', { kind: 'rejection' }))

// Only this fixed, scene-free fixture knows the game declaration at both ends.
function withoutGame(snapshot) {
  assert.equal(snapshot.scenes.length, 0)
  const { game, ...simulation } = snapshot.simulation
  return { ...snapshot, simulation }
}

function read(lab) {
  return lab.worlds.map(({ handle, log }) => ({
    snapshot: withoutGame(lab.live.snapshot(handle)),
    log,
  }))
}

export function openWorkerRoom({ type, data }) {
  if (type !== 'Village' || !Number.isInteger(data?.group) || data.group < 0 || data.group >= workers)
    return deny()
  const lab = new Laboratory(Infinity)
  try {
    const original = lab.worlds[0].handle
    const { game } = lab.live.snapshot(original).simulation
    const saved = { ...data.base, simulation: { ...data.base.simulation, game } }
    lab.live.restore(saved, original.id, original)
    lab.split(perRoom)
    // Lab numbers branches locally. Keep the serial experiment's global choice keys.
    lab.worlds.forEach((branch, i) => {
      branch.choiceKey = data.group * perRoom + i + 1
    })
    return ok({
      join: deny,
      exchange: deny,
      poll: deny,
      revoke: deny,
      pressure: () => ({ pending: 0, outputs: 0 }),
      control(input, budget) {
        if (input?.from !== lab.tick || budget.maxSteps < perRoom) return deny()
        if (input.read && lab.tick === last) return ok({ threadId, rows: read(lab) })
        if (lab.tick >= last) return deny()
        lab.advance()
        return ok(lab.tick <= end ? { threadId, rows: read(lab) } : { threadId, tick: lab.tick })
      },
      close() {
        lab.close()
        return ok(undefined)
      },
    })
  } catch (error) {
    lab.close()
    throw error
  }
}

function take(result) {
  if (!result.ok) throw Error(result.error.code)
  return result.value
}

function distribution(ms) {
  const sorted = ms.toSorted((a, b) => a - b)
  const at = (p) => sorted[Math.ceil(p * sorted.length) - 1]
  return { p50: at(0.5), p95: at(0.95), total: ms.reduce((a, b) => a + b, 0) }
}

// The two paths advance the same villages to the same tick. Alternate the order.
// Only the round trip and the work it requires are timed. Check state afterwards.
async function measure(serial, rooms, pool) {
  const local = [],
    remote = []
  const send = (input) => Promise.all(rooms.map((room) => room.control(input).then(take)))
  for (let from = end; from < last; from++) {
    let replies
    const runLocal = () => {
      const t = performance.now()
      serial.advance()
      local.push(performance.now() - t)
    }
    const runRemote = async () => {
      const t = performance.now()
      replies = await send({ from })
      remote.push(performance.now() - t)
    }
    if (from % 2 === 0) runLocal()
    await runRemote()
    if (from % 2 !== 0) runLocal()
    assert.equal(serial.tick, from + 1)
    assert.ok(replies.every((r, i) => r.tick === serial.tick && pool.current(rooms[i].address)))
    assert.equal(new Set(replies.map((r) => r.threadId)).size, workers)
  }
  const rows = (await send({ from: last, read: true })).flatMap((r) => r.rows)
  assert.deepEqual(rows, read(serial))
  console.log({
    cpu: cpus()[0]?.model,
    platform: platform(),
    arch: arch(),
    warmup,
    samples,
    verifiedAt: last,
    serialMs: distribution(local.slice(warmup)),
    roomMs: distribution(remote.slice(warmup)),
  })
}

async function compare() {
  const serial = new Laboratory(Infinity)
  const pool = roomWorkers({
    program: new URL(import.meta.url),
    size: workers,
    limits: { roomsPerWorker: 1, maxSteps: perRoom },
  })
  try {
    serial.advance(start)
    const saved = serial.live.snapshot(serial.worlds[0].handle)
    const base = withoutGame(saved)
    const open = (group, snapshot) =>
      pool.open({
        roomId: 'Group' + group,
        type: 'Village',
        recovery: 'volatile',
        mode: 'create',
        data: { group, base: snapshot },
      })
    const full = await open(0, saved)
    assert.ok(!full.ok && full.error.code === 'hosting.capacity')
    const rooms = await Promise.all(Array.from({ length: workers }, (_, i) => open(i, base).then(take)))
    serial.split(workers * perRoom)
    const owners = new Set()
    let checked = 0
    for (let from = start; from < end; from++) {
      const replies = await Promise.all(rooms.map((room) => room.control({ from }).then(take)))
      assert.equal(new Set(replies.map((reply) => reply.threadId)).size, workers)
      serial.advance()
      const rows = replies.flatMap((reply, i) => {
        assert.ok(pool.current(rooms[i].address))
        assert.ok(reply.threadId > 0)
        owners.add(reply.threadId)
        return reply.rows
      })
      assert.deepEqual(rows, read(serial))
      checked += rows.length
    }
    assert.equal(owners.size, workers)
    assert.equal(checked, (end - start) * workers * perRoom)
    const first = firstDifference(serial.worlds[0], serial.worlds[1])
    assert.equal(first?.a.tick, 100)
    assert.deepEqual([first.a.who, first.a.job, first.a.at, first.b.at], [1, 6, 81, 82])
    console.log({
      node: process.version,
      workers: owners.size,
      worlds: serial.worlds.length,
      fullBytes: size(saved),
      gameBytes: size(saved.simulation.game),
      baseBytes: size(base),
      rejected: full.error.code,
      checked,
      first,
    })
    if (process.argv.includes('--measure')) await measure(serial, rooms, pool)
  } finally {
    serial.close()
    await pool.close()
  }
  const { rooms, workers: active, outstanding } = pool.inspect()
  assert.deepEqual([rooms, active, outstanding], [0, 0, 0])
  console.log({ rooms, active, outstanding })
}

if (isMainThread) await compare()
