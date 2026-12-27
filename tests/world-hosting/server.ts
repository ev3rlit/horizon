// Run with node --import tsx tests/world-hosting/server.ts
import { createInterface } from 'node:readline'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { compileHosting, roomFragment } from '../../packages/engine/src/hosting'
import { playClient, serveRoom, startPlayServer } from '../../packages/engine/src/hosting/server'
import { sqliteStore } from '../../packages/engine/src/persistence/sqlite'
import { ok } from '../../packages/engine/src/result'
import { cash, stock, items } from '../network-counter'
import { shopDefinition, shops, take } from './h2-fixed'

export function savedShopDefinition() {
  const { fragment, project, sale } = shopDefinition('manual')
  const { timing: _, ...base } = fragment[0].rooms[0]
  const spec = roomFragment('savedStores', { version: 1, rooms: [{ ...base, recovery: 'durable' }] })
  return [spec, project, { sale }] as const
}
export function durableShops() {
  return take(compileHosting(...savedShopDefinition()))
}

async function child(file: string, participantId?: string) {
  const db = new DatabaseSync(file)
  const mode = participantId ? 'resume' : 'create'
  const store = take(sqliteStore(db))
  const order = take(await durableShops().openDurable('store', 'North', { store, seed: 71, mode }))
  const server = take(
    await startPlayServer({
      types: {
        saved: () => ok(order),
        memory: (roomId) => {
          const group = shops('virtual', {}, [roomId])
          return ok({ ...serveRoom(take(group.room(roomId))), close: () => group.close() })
        },
      },
    }),
  )
  try {
    take(await server.create({ type: 'saved', roomId: 'North', requestId: 'first' }))
    if (mode === 'create')
      take(await server.create({ type: 'memory', roomId: 'South', requestId: 'second' }))
    const player = take(
      await server.assign('North', { role: 'player', peer: 'Ada', seat: 'customer', participantId }),
    )
    const spectator = take(
      await server.assign('North', { role: 'spectator', peer: 'Bo', seat: 'other' }),
    )
    // These short-lived local tickets travel only to the test operator through the child pipe.
    process.stdout.write(
      JSON.stringify({ url: server.url, player, spectator, count: server.inspect().rooms }) + '\n',
    )
    for await (const action of createInterface({ input: process.stdin })) {
      if (action === 'stop') break
      if (action === 'step') take(await order.step())
      const status = take(await order.inspect())
      process.stdout.write(
        JSON.stringify({
          steps: status.steps,
          deliveries: status.outbox.map((x) => [x.revision, x.index, x.output.value]),
        }) + '\n',
      )
    }
  } finally {
    take(await server.shutdown())
    db.close()
  }
}

export async function bootShop(file: string, participantId?: string, transport: typeof fetch = fetch) {
  const child = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      fileURLToPath(import.meta.url),
      'host',
      file,
      ...(participantId ? [participantId] : []),
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  )
  const exit = once(child, 'exit')
  let errors = ''
  child.stderr.on('data', (chunk) => {
    errors += chunk
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  async function read() {
    const r = await lines.next()
    if (r.done) throw Error(errors || 'server exited before reply')
    return JSON.parse(r.value)
  }
  try {
    const { url, player, spectator, count } = await read()
    return {
      ada: playClient(url, player, transport),
      bo: playClient(url, spectator, transport),
      count: count as number,
      async inspect(step = false) {
        child.stdin.write(step ? 'step\n' : 'inspect\n')
        return (await read()) as { steps: number; deliveries: number[][] }
      },
      async close() {
        if (child.exitCode === null) child.stdin.end('stop\n')
        const [code] = await exit
        if (code !== 0) throw Error(errors || 'server failed')
      },
    }
  } catch (e) {
    child.kill()
    await exit
    throw e
  }
}

export async function restartExample() {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-http-'))
  const file = join(dir, 'shop.sqlite')
  try {
    const first = await bootShop(file)
    const before = await (async () => {
      try {
        take(await first.ada.connect())
        take(await first.bo.connect())
        const request = first.ada.command(1, 'buy', 2)
        const accepted = take(await first.ada.exchange(request))
        const status = await first.inspect(true)
        return { rooms: first.count, request, accepted: accepted.kind, status }
      } finally {
        await first.close()
      }
    })()
    const second = await bootShop(file, before.request.scope.participantId)
    try {
      take(await second.ada.connect())
      const publicFrame = take(await second.bo.connect())
      const receipt = take(await second.ada.lookup(before.request))
      const status = await second.inspect()
      return {
        rooms: [before.rooms, second.count],
        terms: [before.request.scope.ownerTerm, receipt.scope.ownerTerm],
        results: [before.accepted, receipt.kind, receipt.kind === 'final' ? receipt.status : undefined],
        buyer: [stock, cash, items].map((f) => second.ada.read(f)),
        viewer: publicFrame.packet.fields.map((f) => [f.field, f.value]),
        before: before.status,
        after: status,
      }
    } finally {
      await second.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  if (process.argv[2] === 'host') await child(process.argv[3], process.argv[4])
  else console.log(JSON.stringify(await restartExample()))
}
