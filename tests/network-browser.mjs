import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import { counter, cash, items } from './network-counter.ts'
import { balance, shipments, shop, purchase } from './network-order.ts'
import { browserTest } from './browser.mjs'
import {
  component,
  entity,
  event,
  increment,
  payload,
  ref,
  when,
} from '../packages/engine/src/composition/index.ts'
import {
  network,
  grant,
  replicate,
  serverOnly,
  clientInput,
  compileNetwork,
  serveChannel,
} from '../packages/engine/src/network/index.ts'

const dir = process.env.OUT ?? 'artifacts/engine/network-browser'
await mkdir(dir, { recursive: true })
const x = ref('Lift', 'x')
const nodes = Array.from({ length: 240 }, (_, i) => entity('Marker' + i, component('y', i)))
const source = network(
  counter(),
  shop,
  { ...purchase, id: 'ship' },
  grant('Ada', 'ship'),
  replicate(balance, serverOnly()),
  replicate(shipments, serverOnly()),
  entity('Lift', component('x', 0), when(event('move'), increment('x', payload()))),
  replicate(x, clientInput('Ada', 'move')),
  nodes,
  nodes.map((e) => replicate(ref(e.id, 'y'), serverOnly())),
)
const server = new WebSocketServer({ host: '127.0.0.1', port: 0, perMessageDeflate: false })
await once(server, 'listening')
const addr = server.address()
const host = compileNetwork(source).server('socket')
const faults = []
let peer
server.on('connection', (connection) => {
  peer = serveChannel(host, 'Ada', connection, (issue) => faults.push(issue))
})
try {
  await browserTest(
    async (browser, url) => {
      const page = await browser.newPage()
      try {
        page.on('pageerror', (e) => faults.push(e.message))
        await page.goto(url + '/net-test')
        const results = await page.evaluate(
          async ({ source, x, cash, items, balance, shipments, port }) => {
            const { channelTransport, serveChannel, compileNetwork, replica, remote } =
              await import('/packages/engine/src/network/index.ts')
            const once = (target, name) =>
              new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(Error('timeout ' + name)), 10000)
                target.addEventListener(
                  name,
                  (event) => {
                    clearTimeout(timer)
                    resolve(event)
                  },
                  { once: true },
                )
              })
            function ok(result) {
              if (!result.ok) throw Error(JSON.stringify(result.error))
              return result.value
            }
            async function use(channel) {
              let packets = 0
              channel.addEventListener('message', () => packets++)
              const client = replica('Ada')
              const connection = channelTransport(channel)
              const peer = remote(client, connection.transport)
              ok(await peer.join())
              const parts = packets
              const marker = client.read({ kind: 'ref', entity: 'Marker239', component: 'y' })
              const first = ok(client.command(x, 5, 8))
              const delivery = ok(await peer.send(first))
              ok(await peer.send(first))
              const action = ok(client.act('buy', 2))
              const transaction = ok(await peer.send(action))
              ok(await peer.send(action))
              const invalid = client.act('ship', { quantity: 3, freight: 2.5, unitCost: 1 })
              const shipment = ok(client.act('ship', { quantity: 3, freight: 2.5 }))
              const received = ok(await peer.send(shipment))
              const reordered = { ...shipment, value: { freight: 2.5, quantity: 3 } }
              ok(await peer.send(reordered))
              const update = ok(await peer.sync())
              const order = {
                actions: client.actions().map((item) => item.id),
                accepted: transaction.result.ok,
                balance: client.read(cash),
                items: client.read(items),
                processed: client.processed,
                exposed: JSON.stringify(client.actions()).includes('unitCost'),
                invalid: !invalid.ok && invalid.error.code,
                shipped: received.result.ok,
                balanceAfterShipping: client.read(balance),
                shipments: client.read(shipments),
              }
              const value = client.read(x)
              ok(await peer.join())
              const verified = ok(await peer.confirm(action))
              order.confirmed = verified.result.ok && verified.epoch === 1 && client.epoch === 2
              order.shipmentConfirmed = ok(await peer.confirm(reordered)).result.ok
              const joined = client.online
              ok(await peer.leave())
              connection.dispose()
              const closed = await connection.transport(
                { kind: 'join', version: 1 },
                new AbortController().signal,
              )
              return {
                parts,
                marker,
                order,
                delivery: delivery.result.ok,
                corrections: update.corrections,
                value,
                joined,
                left: !client.online,
                inFlight: connection.inFlight,
                closed: !closed.ok && closed.error.code,
              }
            }
            const link = new WebSocket('ws://127.0.0.1:' + port + '/session')
            await once(link, 'open')
            const ws = await use(link)
            link.close()
            const caller = new RTCPeerConnection({ iceServers: [] })
            const remotePeer = new RTCPeerConnection({ iceServers: [] })
            const channel = caller.createDataChannel('everlight', { ordered: false })
            const pending = once(remotePeer, 'datachannel')
            const opened = once(channel, 'open')
            async function describe(peer, description) {
              await peer.setLocalDescription(description)
              while (peer.iceGatheringState !== 'complete') await once(peer, 'icegatheringstatechange')
              return peer.localDescription
            }
            await remotePeer.setRemoteDescription(await describe(caller, await caller.createOffer()))
            await caller.setRemoteDescription(
              await describe(remotePeer, await remotePeer.createAnswer()),
            )
            const incoming = (await pending).channel
            const { indexedDBStore } = await import('/packages/engine/src/persistence/indexeddb.ts')
            const storage = ok(await indexedDBStore('local-peer'))
            const plan = compileNetwork(source)
            const internal = ok(await plan.rooms(storage).create('rtc'))
            const receiver = serveChannel(internal, 'Ada', incoming)
            await opened
            const rtc = await use(channel)
            const remoteValue = internal.read(x)
            receiver.dispose()
            incoming.close()
            channel.close()
            caller.close()
            remotePeer.close()
            await internal.close()
            storage.close()
            const offline = ok(await indexedDBStore('local-peer'))
            const reopened = ok(await plan.rooms(offline).resume('rtc'))
            const stored = {
              items: reopened.read(items),
              cash: reopened.read(cash),
              x: reopened.read(x),
              shipments: reopened.read(shipments),
              balance: reopened.read(balance),
              pending: reopened.outbox().map((item) => item.output.name),
            }
            await reopened.close()
            offline.close()
            return { ws, rtc, remoteValue, stored }
          },
          { source, x, cash, items, balance, shipments, port: addr.port },
        )
        for (const observation of [results.ws, results.rtc]) {
          assert.ok(observation.parts > 1)
          assert.equal(observation.delivery, true)
          assert.equal(observation.value, 5)
          assert.deepEqual(observation.order, {
            actions: ['buy', 'ship'],
            accepted: true,
            balance: 12,
            items: 2,
            processed: 3,
            exposed: false,
            invalid: 'network.argument',
            shipped: true,
            balanceAfterShipping: 26.5,
            shipments: 1,
            shipmentConfirmed: true,
            confirmed: true,
          })
          assert.equal(observation.marker, 239)
          assert.equal(observation.joined, true)
          assert.equal(observation.left, true)
          assert.equal(observation.inFlight, 0)
          assert.equal(observation.closed, 'network.closed')
          assert.deepEqual(observation.corrections, [{ field: 'Lift.x', predicted: 8, actual: 5 }])
        }
        assert.equal(host.read(x), 5)
        assert.equal(host.read(cash), 12)
        assert.equal(host.read(items), 2)
        assert.equal(host.read(shipments), 1)
        assert.equal(host.read(balance), 26.5)
        assert.equal(results.remoteValue, 5)
        assert.deepEqual(results.stored, {
          items: 2,
          cash: 12,
          x: 5,
          shipments: 1,
          balance: 26.5,
          pending: ['supplied', 'billed'],
        })
        assert.deepEqual(faults, [])
        await writeFile(dir + '/results.json', JSON.stringify(results, null, 2))
        console.log('PASS WebSocket and local WebRTC data channel', results)
      } finally {
        await page.close()
      }
    },
    [
      {
        name: 'net-test',
        configureServer(s) {
          s.middlewares.use('/net-test', (_req, res) => {
            res.setHeader('Content-Type', 'text/html')
            res.end('<title>Local network tests</title>')
          })
        },
      },
    ],
  )
} finally {
  peer?.dispose()
  host.dispose()
  for (const connection of server.clients) connection.terminate()
  await new Promise((resolve) => server.close(resolve))
}
