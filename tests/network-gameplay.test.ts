import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { ref, type Result } from '../packages/engine/src/composition'
import { combatant, strike } from '../packages/engine/src/gameplay'
import { compileDomain, domainResult, sphere, sweep } from '../packages/engine/src/domains'
import {
  compileNetwork,
  grant,
  httpTransport,
  localOnly,
  network,
  networkResponse,
  remote,
  replica,
  replicate,
  replicatedFields,
  replicationContract,
  serverOnly,
  visibleTo,
} from '../packages/engine/src/network'
import { memoryStore } from '../packages/engine/src/persistence'

function read<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function rejection(result: Result<unknown>, code: string) {
  if (result.ok) assert.fail('Expected ' + code)
  assert.equal(result.error.code, code, JSON.stringify(result.error))
  return result.error
}
const energy = ref('Ranger', 'energy'),
  until = ref('Ranger', 'readyAt'),
  health = ref('Tower', 'health')
const plan = read(
  domainResult(
    combatant({ id: 'Ranger', health: 4, energy: 7 }),
    combatant({ id: 'Tower', health: 10, shielded: true }),
    combatant({ id: 'Hidden', health: 9 }),
    strike({ id: 'arrow', actor: 'Ranger', cost: 3, damage: 6, cooldown: '250ms' }),
    sphere('Hidden', [0, 0, 7], 1),
    sphere('Tower', [0, 0, 4], 1),
    sweep('fire', 'arrow', { from: [0, 0, 0], to: [0, 0, 10] }),
  ),
)
const policy = replicationContract(
  'Quiver',
  1,
  replicate(health, serverOnly()),
  replicate(energy, serverOnly(), visibleTo('Ada')),
  localOnly(until),
  localOnly(ref('Hidden', 'health')),
  localOnly(ref('Tower', 'shield')),
)
const arena = network(plan, policy, replicatedFields(policy), grant('Ada', 'fire', 'ability.cooldown'))

test('A lost hit response, a room restart and a second viewer share one damage and one recovery per arrow', async (t) => {
  const solo = compileDomain(plan).create()
  const rooms = compileNetwork(JSON.parse(JSON.stringify(arena))).rooms(memoryStore())
  let room = read(await rooms.create('range'))
  const retries: { body: string; reply: string }[] = []
  const traffic = { Ada: [] as string[], Bo: [] as string[] }
  const server = createServer(async (req, res) => {
    const peer = req.url === '/player' ? 'Ada' : 'Bo'
    let body = ''
    for await (const chunk of req) body += chunk
    const response = await networkResponse(
      room,
      peer,
      new Request('http://localhost/range', { method: 'POST', body }),
    )
    const raw = await response.text()
    traffic[peer].push(raw)
    const message = JSON.parse(body)
    if (message.kind === 'act' && message.sequence === 2) {
      retries.push({ body, reply: raw })
      if (retries.length === 1) {
        res.destroy()
        return
      }
    }
    res.writeHead(response.status, { 'Content-Type': 'application/json' })
    res.end(raw)
  })
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await room.close()
    solo.run.dispose()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = 'http://127.0.0.1:' + address.port
  const transport = httpTransport(base + '/player')
  const connect = async () => {
    const player = replica('Ada'),
      audience = replica('Bo')
    const owner = remote(player, transport)
    const viewer = remote(audience, httpTransport(base + '/audience'))
    read(await owner.join())
    read(await viewer.join())
    rejection(audience.act('fire'), 'network.authority')
    rejection(player.command(energy, 42), 'network.authority')
    return {
      player,
      audience,
      owner,
      viewer,
      async check() {
        read(await owner.sync())
        read(await viewer.sync())
        assert.deepEqual(room.snapshot(), solo.run.snapshot())
        assert.equal(player.read(health), solo.run.read(health))
        assert.equal(player.read(energy), solo.run.read(energy))
        assert.equal(player.read(until), undefined)
        assert.equal(audience.read(energy), undefined)
        assert.equal(audience.read(health), solo.run.read(health))
      },
    }
  }
  const first = await connect()
  const guard = read(await first.owner.send(read(first.player.act('fire'))))
  rejection(guard.result, 'network.actionRejected')
  rejection(solo.act('fire'), 'target.shielded')
  assert.deepEqual(room.outbox(), [])
  await first.check()
  read(await room.send('shield', { up: 0 }, 'Tower'))
  solo.run.send('shield', { up: 0 }, 'Tower')
  const shot = read(first.player.act('fire'))
  rejection(await first.owner.send({ ...shot, entity: 'Hidden' } as typeof shot), 'schema.invalid')
  const hit = read(await first.owner.send(shot))
  assert.equal(hit.result.ok, true)
  assert.equal(retries.length, 2)
  assert.deepEqual(retries[1], retries[0])
  assert.equal(read(solo.act('fire')).contact?.entity, 'Tower')
  assert.equal(room.read(energy), 4)
  assert.equal(room.read(health), 4)
  assert.deepEqual(
    room.outbox().map((q) => q.output.name),
    ['contact'],
  )
  await first.check()
  read(await room.advanceToTick(249999))
  solo.run.advanceToTick(249999)
  await room.close()
  room = read(await rooms.resume('range'))
  const next = await connect()
  assert.deepEqual(read(await next.owner.confirm(shot)), hit)
  const tooEarly = read(await next.owner.send(read(next.player.act('fire'))))
  const error = rejection(tooEarly.result, 'ability.cooldown')
  assert.deepEqual(error.context, { committed: false })
  assert.deepEqual(error.path, [])
  const local = rejection(solo.act('fire'), 'ability.cooldown')
  assert.deepEqual(local.context.details, { readyAt: 250000, remainingTicks: 1 })
  await next.check()
  read(await room.advanceToTick(250000))
  solo.run.advanceToTick(250000)
  assert.equal(read(await next.owner.send(read(next.player.act('fire')))).result.ok, true)
  read(solo.act('fire'))
  read(await room.advanceToTick(500000))
  solo.run.advanceToTick(500000)
  await next.check()
  assert.equal(room.read(health), 0)
  assert.equal(room.read(energy), 1)
  assert.deepEqual(
    room.outbox().map((q) => [q.output.name, q.output.value]),
    [
      ['contact', 4],
      ['ready', 250000],
      ['contact', 0],
      ['ready', 500000],
    ],
  )
  assert.doesNotMatch(traffic.Bo.join(''), /energy|fire|Ada/)
  for (const raw of Object.values(traffic))
    assert.doesNotMatch(
      raw.join(''),
      /details|remainingTicks|readyAt|target.shielded|Hidden|contact|arrow|shield|combatant/,
    )
})
