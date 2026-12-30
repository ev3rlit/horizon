import { responder } from '../../packages/engine/src/cpu/endpoint.ts'
import { claimCpu, createCpuPool } from '../../packages/engine/src/cpu/internal.ts'
import { encode, fault, MiB } from '../../packages/engine/src/cpu/wire.ts'

// Each lane has its own real MessagePort and protocol state. One dedicated worker
// serves the ports so probing all 16 root sizes does not require 136 workers.
export function attachWidthPort(port) {
  let prefix
  const handle = responder(
    {
      execution(packet, slot) {
        if (packet.part === 'prefix') prefix = packet.tag
        if (prefix !== packet.tag) throw fault('execution', 'workerProtocol')
        if (packet.part === 'finish' && slot === packet.fail)
          throw fault('execution', 'workerCapacity', { slot })
        if (packet.part === 'hold' && packet.bytes.at(-1) !== 123)
          throw fault('execution', 'workerProtocol')
        return { slot, tag: prefix, part: packet.part }
      },
    },
    (data, transfer) => port.postMessage(data, transfer),
  )
  port.onmessage = ({ data }) => handle(data)
}

function barrier() {
  let open
  const ready = new Promise((resolve) => {
    open = resolve
  })
  return { ready, open }
}

async function probe(worker, width, capacity) {
  const drain = barrier(),
    started = barrier()
  const hot = Math.min(width, 2)
  let pending,
    stops = 0,
    launches = 0
  const root = createCpuPool(width, capacity, (_, receive, fail) => {
    launches++
    const { port1, port2 } = new MessageChannel()
    worker.postMessage(port2, [port2])
    port1.onmessageerror = fail
    port1.onmessage = ({ data }) => {
      if (pending && data.header.phase === 'install' && data.value.value?.part === 'hold') {
        pending.open({ data, receive })
        pending = undefined
      } else receive(data)
    }
    return {
      send: (data, transfer) => port1.postMessage(data, transfer),
      async terminate() {
        if (++stops === hot) started.open()
        await drain.ready
        port1.close()
      },
    }
  })
  function check(ok, label) {
    if (!ok) throw Error('C1 width ' + width + ' · ' + label + ' ' + JSON.stringify(root.inspect()))
  }
  function state(used, retiring, count = 0, bytes = 0) {
    const s = root.inspect()
    check(
      s.used === used &&
        s.retiring === retiring &&
        s.used + s.retiring <= width &&
        s.pending === count &&
        s.bytes === bytes,
      'expected used/retiring/pending/bytes ' + [used, retiring, count, bytes].join('/'),
    )
  }
  function refuse(action, code) {
    try {
      action()
    } catch (e) {
      return check(e.data?.code === 'execution.' + code, 'wrong refusal ' + e.message)
    }
    check(false, 'accepted ' + code)
  }
  function install(lease, slot, part, tag) {
    return lease.call(slot, 'execution', { phase: 'install', tag, part, fail: width - 1 })
  }
  async function hold(lease, tag, transfer) {
    const waiting = (pending = barrier())
    const bytes = new Uint8Array(256)
    bytes[255] = 123
    const packet = { phase: 'install', tag, part: 'hold', bytes }
    const cost = encode(packet).size * 2 - (transfer ? bytes.byteLength : 0)
    const charge = root.inspect().bytes
    const reply = lease.call(0, 'execution', packet, transfer ? { transfer: [bytes.buffer] } : {}).then(
      (value) => ({ value }),
      (error) => ({ error }),
    )
    const held = await Promise.race([waiting.ready, reply])
    check(held.receive, 'reply bypassed hold ' + JSON.stringify(held))
    check(bytes.byteLength === (transfer ? 0 : 256), 'buffer ownership')
    state(width, 0, 1, charge + cost)
    return { ...held, reply }
  }
  try {
    refuse(() => claimCpu(root, width, capacity + 1), 'workerCapacity')
    state(0, 0)
    const full = claimCpu(root, width, capacity)
    state(width, 0, 0, capacity)
    await full.release()
    const lease = claimCpu(root, width, 64)
    const generation = lease.generations[0]
    const slots = width === 1 ? [0] : [0, width - 1]
    // A one-lane root can fail partway through an install too. First accept
    // the prefix on each opened lane, then fail only the last lane's suffix.
    for (const slot of slots) {
      const prefix = await install(lease, slot, 'prefix', 'old')
      check(prefix.slot === slot && prefix.tag === 'old', 'prefix')
    }
    const results = await Promise.allSettled(slots.map((slot) => install(lease, slot, 'finish', 'old')))
    check(results.at(-1).reason?.data?.code === 'execution.workerCapacity', 'last install failed')
    if (width > 1) check(results[0].value?.part === 'finish', 'first install succeeded')
    state(width, 0, 0, 64)
    refuse(() => claimCpu(root, 1), 'workerBusy')
    const old = await hold(lease, 'old', false)
    const retiring = lease.release()
    await started.ready
    check((await old.reply).error?.data?.code === 'execution.workerClosed', 'cancel pending install')
    const duplicate = lease.release()
    old.receive(old.data)
    state(0, hot, 0, 64)
    refuse(() => claimCpu(root, width), 'workerBusy')
    state(0, hot, 0, 64)
    const spare = width > hot ? claimCpu(root, width - hot) : undefined
    check(!spare || spare.slots.every((slot) => !slots.includes(slot)), 'retiring lane reused')
    state(width - hot, hot, 0, 64)
    refuse(() => claimCpu(root, 1), 'workerBusy')
    await spare?.release()
    drain.open()
    await Promise.all([retiring, duplicate])
    state(0, 0)
    const next = claimCpu(root, width, 32)
    check(next.generations[0] > generation, 'generation')
    await lease.release()
    state(width, 0, 0, 32)
    refuse(() => claimCpu(root, 1), 'workerBusy')
    await install(next, 0, 'prefix', 'new')
    const fresh = await hold(next, 'new', true)
    const before = root.inspect()
    check(before.pending === 1 && before.bytes > 32, 'pending replacement')
    // Replay on the old callback, then on the replacement port. The old
    // packet is valid and even has a higher request number, but an old owner.
    check(old.data.header.request > fresh.data.header.request, 'old request order')
    old.receive(old.data)
    fresh.receive(old.data)
    state(width, 0, 1, before.bytes)
    fresh.receive(fresh.data)
    const result = await fresh.reply
    check(result.value?.tag === 'new' && result.value?.slot === 0, 'replacement result')
    state(width, 0, 0, 32)
    await next.release()
    check(launches === hot + 1 && launches === stops, 'ports stopped')
    state(0, 0)
  } finally {
    drain.open()
    await root.close()
  }
}

export async function verifyWidths(worker, capacity = 128 * MiB) {
  let url
  if (!worker) {
    const source =
      'import { attachWidthPort } from ' +
      JSON.stringify(import.meta.url) +
      ';self.onmessage = ({data}) => attachWidthPort(data)'
    url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
    worker = new Worker(url, { type: 'module' })
  }
  try {
    for (let width = 1; width <= 16; width++) await probe(worker, width, capacity)
  } finally {
    if (url) {
      worker.terminate()
      URL.revokeObjectURL(url)
    }
  }
}
