import assert from 'node:assert/strict'
import test from 'node:test'
import * as r from '@everlight/rendering/representation'
import * as observation from 'everlight-engine/observation'
import { boxMesh } from '../src/scene/meshes'

const sources = { tile: { provides: ['coverage'] }, other: { provides: ['coverage'] } }
const program = r.compile(
  {
    version: 1,
    subject: 'grove',
    offers: Object.keys(sources).map((field) => ({
      id: field + 'View',
      use: 'source.direct@1',
      from: field,
      options: {},
    })),
    demands: [{ id: 'light', requires: ['coverage'] }],
  },
  sources,
  r.standard,
)
const fields = {
  tile: { deviceBytes: 0, decodedBytes: 4096 },
  other: { deviceBytes: 0, decodedBytes: 4096 },
}
const requests = [{ id: 'sun', demand: 'light', routes: [{ offer: 'tileView' }] }]
const budget = { deviceBytes: 0 }
function source(tile: unknown, revision = 42) {
  const grant = observation.authorize({
    id: 'reader',
    scope: 'grove',
    generation: 1,
    fields: ['tile', 'other'],
    span: [0, 50],
  })
  const pin = observation.pin(
    {
      source: 'live',
      scope: 'grove',
      generation: 1,
      revision,
      at: revision,
      committedThrough: revision,
      values: { tile, other: tile },
    },
    grant,
  )
  assert(pin.ok)
  return { read: pin.value, grant }
}
const pack = () =>
  r.archive.pack({
    kind: 'statistics',
    value: r.statistics.estimate(
      {
        id: 'grove',
        measure: 'projected',
        basis: 'local',
        band: 'field',
        direction: [0, -1, 0],
      },
      [{ weight: 1, coverage: 0.75 }],
    ),
  })

test('R8/R14 | only requested pages enter the next boundary, even for concurrent consumers', async () => {
  const { entry, data } = await pack(),
    { read, grant } = source(entry)
  const fetches: string[] = []
  const store = r.stream(program, read, fields, async (field, e) => {
    fetches.push(field)
    assert.deepEqual(e, entry)
    return data
  })
  assert.equal(
    store.query(0, requests, { ...budget, readBytes: data.length - 1 }).decision.status,
    'unsatisfied',
  )
  const first = store.query(1, requests, budget)
  assert.equal(first.decision.status, 'waiting')
  assert.deepEqual(fetches, [])
  await Promise.all([store.load(first.decision), store.load(first.decision)])
  assert.equal(store.stats().staged, 1)
  assert.deepEqual(fetches, ['tile'])
  assert.throws(() => first.value('sun'))
  assert.throws(() => store.query(1, requests, budget))
  const second = store.query(2, requests, { ...budget, readBytes: 0 })
  assert.equal(second.decision.status, 'ready')
  assert.equal(r.statistics.read(second.value('sun') as r.statistics.Tile).coverage, 0.75)
  assert.equal(second.decision.current?.cost.hostBytes, 4096 + entry.bytes)
  store.evict('tile')
  assert.throws(() => second.value('sun'))
  const third = store.query(3, requests, budget)
  assert.equal(third.decision.status, 'waiting')
  await store.load(third.decision)
  assert.deepEqual(fetches, ['tile', 'tile'])
  const fourth = store.query(4, requests, budget)
  assert.equal(fourth.valid(), true)
  assert.equal(second.valid(), false)
  grant.revoke()
  assert.throws(() => fourth.value('sun'))
  store.close()
  assert.equal(store.stats().encodedBytes, 0)
})

test('R6/R8 | an authenticated page still needs the declared domain and measured channels', async () => {
  const { entry, data } = await pack()
  for (const tile of [
    { provides: ['density'] },
    { provides: ['coverage'], conditions: { measure: 'surface' } },
    { provides: ['tile', 'slope'] },
    { provides: ['tile', 'sourceId'] },
  ] as r.Supply[]) {
    const p = r.compile(
      { ...program.source, demands: [{ id: 'light', requires: tile.provides }] },
      { ...sources, tile },
      r.standard,
    )
    const store = r.stream(p, source(entry).read, fields, async () => data)
    await assert.rejects(store.load(store.query(1, requests, budget).decision), /decoded asset/)
    assert.equal(store.stats().staged, 0)
    store.close()
  }
})

test('R7/R10 | select native points, intersect triangles and integrate an off-screen caster with the same ray', async () => {
  const pages = new Map([
    ['stone', await r.archive.pack({ kind: 'mesh', value: boxMesh('rock') })],
    [
      'mist',
      await r.archive.pack({
        kind: 'voxel',
        value: r.voxel.block({
          origin: [-0.5, -0.5, -1],
          size: [1, 1, 2],
          cellM: 1,
          density: [Math.LN2, Math.LN2],
        }),
      }),
    ],
    [
      'scan',
      await r.archive.pack({
        kind: 'points',
        value: r.points.block({
          origin: [0, 0, 0],
          stepM: 0,
          samples: [{ id: 'leaf', center: [0, 0, 0], radius: 0.2, color: [1, 0, 0] }],
        }),
      }),
    ],
  ])
  const p = r.compile(
    {
      version: 1,
      subject: 'grove',
      offers: [
        { id: 'brick', from: 'stone', use: 'mesh.brick@1', options: { size: 8 } },
        { id: 'trace', from: ['brick', 'ray'], use: 'mesh.intersect@1', options: {} },
        { id: 'light', from: ['mist', 'ray'], use: 'voxel.integrate@1', options: { maxM: 8 } },
        { id: 'sample', from: ['scan', 'ray'], use: 'points.select@1', options: { mode: 'points' } },
      ],
      demands: [
        { id: 'pick', requires: ['sampleId'] },
        { id: 'wall', requires: ['surfaceHit'] },
        { id: 'shadow', requires: ['transmission'] },
      ],
    },
    {
      stone: { provides: ['mesh'] },
      mist: { provides: ['density'] },
      scan: { provides: ['points'] },
      ray: { provides: ['ray'] },
    },
    r.standard,
  )
  const grant = observation.authorize({
    id: 'survey',
    scope: 'grove',
    generation: 1,
    fields: ['stone', 'mist', 'scan', 'ray'],
    span: [0, 9],
  })
  const pin = (revision: number, x: number) => {
    const result = observation.pin(
      {
        source: 'live',
        scope: 'grove',
        generation: 1,
        at: revision,
        revision,
        committedThrough: revision,
        values: {
          ...Object.fromEntries([...pages].map(([k, p]) => [k, p.entry])),
          ray: { origin: [x, 0, 4], direction: [0, 0, -1] },
        },
      },
      grant,
    )
    assert(result.ok)
    return result.value
  }
  const store = r.stream(
    p,
    pin(1, 0),
    Object.fromEntries([...pages.keys()].map((k) => [k, fields.tile])),
    async (key) => pages.get(key)!.data,
  )
  const jobs = ['pick', 'wall', 'shadow'].map((id) => ({
    id,
    demand: id,
    routes: ['sample', 'trace', 'light'].map((offer) => ({ offer })),
  }))
  await store.load(store.query(1, jobs, budget).decision)
  const hit = store.query(2, jobs, budget)
  assert.equal((hit.value('pick') as r.points.Hit).id, 'leaf')
  assert.equal((hit.value('wall') as { distance: number }).distance, 3.5)
  assert(Math.abs((hit.value('shadow') as { transmission: number }).transmission - 0.25) < 1e-7)
  store.replace(pin(2, 3))
  assert.throws(() => hit.value('shadow'))
  await store.load(store.query(3, jobs, budget).decision)
  const miss = store.query(4, jobs, budget)
  assert.equal(miss.value('pick'), null)
  assert.equal(miss.value('wall'), null)
  assert.equal((miss.value('shadow') as { transmission: number }).transmission, 1)
  assert.equal(store.stats().started, 3)
  store.close()
})

test('R8 | direct reads cannot mutate verified bytes in a later evaluation', async () => {
  const { entry, data } = await r.archive.pack({
    kind: 'voxel',
    value: r.voxel.block({ origin: [0, 0, 0], size: [1, 1, 1], cellM: 1, density: [1] }),
  })
  const voxels = r.compile(
    { ...program.source, demands: [{ id: 'light', requires: ['density'] }] },
    { tile: { provides: ['density'] }, other: { provides: ['density'] } },
    r.standard,
  )
  const store = r.stream(voxels, source(entry).read, fields, async () => data)
  await store.load(store.query(1, requests, budget).decision)
  const block = (seq: number) => store.query(seq, requests, budget).value('sun') as r.voxel.Block
  block(2).density[0] = 999
  assert.equal(block(3).density[0], 1)
  store.close()
})

test('R11 | an old completion after an edit cannot publish or restore read grants', async () => {
  const { entry, data } = await pack()
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const store = r.stream(program, source(entry).read, fields, async () => {
    await pending
    return data
  })
  const request = store.query(1, requests, budget)
  const work = store.load(request.decision)
  store.replace(source(entry, 43).read)
  release()
  await assert.rejects(work)
  assert.equal(store.stats().staged, 0)
  await assert.rejects(store.load(request.decision))
  assert.equal(store.prepare(requests, budget, { seq: 2, deviceGeneration: 1 }).selection, null)
  store.close()
})

test('R3/R4 | declared readiness alone never allows an effectful read or revives a released lease', async () => {
  const owner = r.createResidency({ device: 'gpu', bytes: 8, uploadBytes: 8, write: async () => {} })
  const { read, grant } = source(7)
  const lease = await owner.reserve(
    {
      read,
      id: 'p',
      scope: 'grove',
      generation: 1,
      at: 42,
      output: 'tile',
      quality: 'raw',
      data: new Uint8Array(4),
    },
    grant,
  )
  const publication = r.published(owner, read, new Map([['p', lease]]))
  const get = (proof?: r.Publication) =>
    r.query(
      program,
      read,
      [
        {
          ...requests[0],
          routes: [
            {
              offer: 'tileView',
              version: r.version(read),
              pages: [{ id: 'p', output: 'tile', bytes: 4, ready: true }],
            },
          ],
        },
      ],
      { deviceBytes: 4 },
      proof,
    )
  assert.throws(() => get())
  assert.throws(() => get(publication))
  owner.begin(1)
  owner.advance(lease)
  await owner.flush()
  owner.begin(2)
  assert(owner.publish([lease]))
  assert.throws(() => get(r.published(owner, source(7).read, new Map([['p', lease]]))))
  assert.throws(() =>
    r.query(
      program,
      read,
      [
        {
          ...requests[0],
          routes: [
            {
              offer: 'otherView',
              version: r.version(read),
              pages: [{ id: 'p', output: 'tile', bytes: 4, ready: true }],
            },
          ],
        },
      ],
      { deviceBytes: 4 },
      publication,
    ),
  )
  const result = get(publication)
  assert.equal(result.value('sun'), 7)
  owner.release(lease)
  assert.throws(() => result.value('sun'))
})

test('R5/R6 | occupancy and missing slopes cannot become measured display data', () => {
  const occupancy = r.voxel.block({
    origin: [0, 0, 0],
    size: [1, 1, 1],
    cellM: 1,
    states: [r.voxel.occupied],
  })
  const derive = (use: string, options: unknown, input: unknown, supply: r.Supply) => {
    const p = r.compile(
      {
        version: 1,
        subject: 'grove',
        offers: [{ id: 'v', from: 'tile', use, options }],
        demands: [{ id: 'read', requires: ['display'] }],
      },
      { tile: supply },
      r.standard,
    )
    return p.evaluate(source(0).read, ['v'], () => input)
  }
  assert.throws(
    () => derive('voxel.display@1', { radiance: [0, 1, 0] }, occupancy, { provides: ['density'] }),
    /Occupancy/,
  )
  assert.throws(
    () =>
      derive(
        'voxel.display@1',
        { radiance: [0, 1, 0] },
        { ...occupancy, states: [r.voxel.unknown], hasDensity: true },
        { provides: ['density'] },
      ),
    /Missing extinction/,
  )
  const conditions = { measure: 'projected', basis: 'local', band: 'leaf', direction: '0,-1,0' }
  assert.throws(
    () =>
      derive(
        'statistics.estimate@1',
        { ...conditions, direction: [0, -1, 0], id: 'tile1' },
        [{ coverage: 1, weight: 1 }],
        { provides: ['areaSamples', 'slope'], conditions },
      ),
    /measured values/,
  )
})
