import assert from 'node:assert/strict'
import test from 'node:test'
import { component, entity, game } from 'everlight-engine/composition'
import { compileWorlds } from 'everlight-engine/worlds'
import {
  createAuthoringAssets,
  type AuthoringAsset,
} from '../../packages/engine/src/continuous/resources.js'

const key = {
  scope: 'facility',
  revision: 'v1',
  byteLength: 4,
  format: 'u32',
  interpretation: 'millimetres',
}
const asBytes = (n: number) => new Uint8Array(new Uint32Array([n]).buffer)
const width = (asset: AuthoringAsset) => new Uint32Array(asset.bytes().buffer)[0]
const world = compileWorlds({
  version: 1,
  definitions: [
    {
      id: 'room',
      assets: ['door', 'wide'],
      game: game(entity('Hero', component('hp', 100))),
    },
  ],
})
const view = { id: 'front', camera: 'eye', target: 'display' as const, assets: ['door'] }
test('T02 | isolated runtime hosts lease a single immutable source per revision', async () => {
  const original = asBytes(2400)
  let loads = 0
  const assets = createAuthoringAssets({
    load: async (k) => {
      loads++
      return k.revision === 'v1' ? original : asBytes(4800)
    },
  })
  const manifest = { door: key, wide: { ...key, revision: 'v2' } }
  const a = world.create(assets.host('A', manifest)),
    b = world.create(assets.host('B', manifest))
  const main = a.instantiate('room', 'A', 7)
  a.start(main)
  const branch = b.restore(a.snapshot(main), 'B')
  const displays = new Map<string, AuthoringAsset>()
  const mount = (id: string) => (m: ReadonlyMap<string, AuthoringAsset>) => {
    displays.set(id, [...m.values()][0])
    return {
      draw() {},
      dispose() {
        displays.delete(id)
      },
    }
  }
  const [front, side, edit] = await Promise.all([
    a.openView(main, view, mount('front')),
    a.openView(main, { ...view, id: 'side' }, mount('side')),
    b.openView(branch, view, mount('edit')),
  ])
  assert.equal(loads, 1)
  const first = displays.get('front')!
  assert.equal(displays.get('side'), first)
  assert.equal(displays.get('edit'), first)
  original.fill(0)
  displays.get('edit')!.bytes().fill(1)
  assert.equal(width(first), 2400)
  const wide = await b.openView(branch, { ...view, id: 'preview', assets: ['wide'] }, mount('preview'))
  b.closeView(edit)
  assert.equal(loads, 2)
  assert.equal(width(displays.get('preview')!), 4800)
  assert.equal(width(displays.get('front')!), 2400)
  assert.equal(width(displays.get('side')!), 2400)
  b.closeView(wide)
  b.close()
  a.closeView(side)
  a.closeView(front)
  a.close()
  assert.equal(assets.stats().reserved, 0)
  assert.equal(assets.stats().references, 0)
})
test('T03 | one cancelled reader cannot revoke a sibling or borrow another permission domain', async () => {
  let finish!: (v: Uint8Array) => void
  const supplied = new Promise<Uint8Array>((r) => {
    finish = r
  })
  const assets = createAuthoringAssets({
    maxBytes: 4,
    authorize: (owner) => owner !== 'visitor',
    load: () => supplied,
  })
  const abort = new AbortController()
  const a = assets.acquire('A', key, abort.signal)
  const b = assets.acquire('B', key)
  abort.abort()
  await assert.rejects(a)
  await assert.rejects(assets.acquire('visitor', key), /assetDenied/)
  finish(asBytes(2400))
  const lease = await b
  assert.equal(width(lease.value), 2400)
  assert.equal(assets.stats().attempts, 1)
  await assert.rejects(assets.acquire('A', { ...key, scope: 'other' }))
  assert.equal(assets.stats().reserved, 4)
  lease.release()
  lease.release()
  assert.equal(assets.stats().reserved, 0)
})
