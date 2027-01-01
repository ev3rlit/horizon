import assert from 'node:assert/strict'
import test from 'node:test'
import * as representation from '@everlight/rendering/representation'
import * as observation from 'everlight-engine/observation'
import * as offline from '@everlight/rendering/offline'
import { render, feature, pass, write } from '@everlight/rendering'
import { createRenderer } from '@everlight/rendering/host'
import { frame, bilinearResolve, simpleToneMap, present } from '@everlight/rendering/features'
import { createRecordingDevice } from '../../src/device/recording'

const source = {
  unit: 'kg/m^3',
  band: 'visible',
  coefficient: 1,
  cellM: 1,
  origin: [0, 0, 0],
  size: [1, 1, 1],
  values: [0.1],
} satisfies representation.MediumGrid

function project(value: unknown = source, at = 1, originRevision = 0, latest = at) {
  const grant = observation.authorize({
    id: 'reader',
    scope: 'east',
    generation: 1,
    fields: ['dust'],
    span: [0, 8],
  })
  const result = observation.pin(
    {
      source: 'live',
      scope: 'east',
      generation: 1,
      at,
      revision: at,
      originRevision,
      latest,
      committedThrough: latest,
      values: { dust: value },
    },
    grant,
  )
  assert.ok(result.ok)
  return { read: result.value, grant }
}

const ray = { origin: [0, 0.5, 0.5], direction: [1, 0, 0] } as const
const close = (a: number, b: number, e = 1e-12) => assert.ok(Math.abs(a - b) < e, [a, b].join(' vs '))

test('A1, A3.2: preserve a single extinction contribution under representation and pin changes', () => {
  const { read, grant } = project()
  const medium = representation.medium(read, 'dust')
  assert.equal(medium.version.scope, 'east')
  for (const depth of [0, 0.5, 1, 2]) {
    const got = medium.trace(ray, depth)
    close(got.transmission!, Math.exp(-Math.fround(0.1) * Math.min(depth, 1)))
    close(got.transmission!, Math.exp(-0.1 * Math.min(depth, 1)), 1e-8)
  }
  const display = medium.sampled()
  display.volume!.block.density[0] = 1
  close(medium.image(1, 1)[0], Math.exp(-Math.fround(0.1)))
  for (const n of [1, 4]) {
    const finer = project({ ...source, size: [n, n, n], cellM: 1 / n, values: Array(n ** 3).fill(0.07) })
    close(representation.medium(finer.read, 'dust').trace(ray).transmission!, Math.exp(-0.07), 1e-8)
  }
  grant.revoke()
  assert.equal(display.valid?.(), false)
  assert.throws(() => medium.sampled())
  assert.throws(() => medium.trace(ray))
  assert.throws(() => medium.image(1, 1))
})

test('A1.2: unit, band, lag, coefficient and extent are checked before using a replacement', () => {
  const bind = representation.prepareMedium('dust', 'visible')
  const prior = bind(project().read)
  for (const value of [
    { ...source, unit: 'lx' },
    { ...source, band: 'infrared' },
    { ...source, unit: '1/m' },
    { ...source, coefficient: -1 },
    { ...source, values: [-1] },
    { ...source, size: [2, 2, 1] },
    { unit: 'kg/m^3', band: 'visible', origin: [0, 0, 0], size: [1, 1, 1], values: [0.1], cellM: 1 },
  ])
    assert.throws(() => bind(project(value).read).sampled())
  assert.throws(() => bind(project(source, 1, 0, 2).read))
  assert.throws(() => representation.medium(project().read, 'missing'))
  close(prior.trace(ray).transmission!, Math.exp(-0.1), 1e-8)
  prior.release()
  prior.release()
  assert.throws(() => prior.sampled())
})

test('A4.3: same public provider feeds a planned ray query and refuses stale versions and excess cost', () => {
  const p = representation.compile(
    {
      version: 1,
      subject: 'optics',
      offers: [
        { id: 'coefficient', from: 'dust', use: 'field.extinction@1', options: { band: 'visible' } },
        { id: 'display', from: 'coefficient', use: 'voxel.display@1', options: { radiance: [0, 0, 0] } },
      ],
      demands: [{ id: 'light', requires: ['transfer'] }],
    },
    { dust: { provides: ['medium'], conditions: { band: 'visible' } } },
    { ...representation.standard, 'field.extinction@1': representation.extinction },
  )
  const { read } = project()
  const next = project(source, 1, 2)
  const request = [
    {
      id: 'view',
      demand: 'light',
      routes: [{ offer: 'display', workBytes: 16, version: representation.version(read) }],
    },
  ]
  const low = representation.plan(p, read, request, { deviceBytes: 15 })
  assert.equal(low.status, 'unsatisfied')
  const old = representation.plan(p, next.read, request, { deviceBytes: 16 })
  assert.equal(old.status, 'unsatisfied')
  const ready = representation.query(p, read, request, { deviceBytes: 16 })
  assert.equal(ready.decision.status, 'ready')
  const frame = ready.value('view') as representation.SampledFrame
  close(frame.volume!.block.density[0], Math.fround(0.1))
  read.release()
  assert.throws(() => ready.value('view'))
})

test('A4.3: a page in flight cannot be installed on a different origin or a later cut', async () => {
  const block = representation.medium(project().read, 'dust').sampled().volume!.block
  const packed = await representation.archive.pack({ kind: 'voxel', value: block })
  const p = representation.compile(
    {
      version: 1,
      subject: 'optics',
      offers: [{ id: 'show', from: 'dust', use: 'voxel.display@1', options: { radiance: [0, 0, 0] } }],
      demands: [{ id: 'light', requires: ['transfer'] }],
    },
    { dust: { provides: ['density'] } },
    representation.standard,
  )
  const first = project(packed.entry),
    next = project(packed.entry, 2, 1)
  const deferred = Promise.withResolvers<void>()
  const session = representation.stream(
    p,
    first.read,
    { dust: { deviceBytes: 4, decodedBytes: 5 } },
    async () => {
      await deferred.promise
      return packed.data.slice()
    },
  )
  const request = [{ id: 'view', demand: 'light', routes: [{ offer: 'show' }] }]
  const query = (seq: number) => session.query(seq, request, { deviceBytes: 4 })
  try {
    const q = query(1)
    assert.equal(q.decision.status, 'waiting')
    const late = session.load(q.decision)
    session.replace(next.read)
    deferred.resolve()
    await assert.rejects(late)
    const q2 = query(2)
    await session.load(q2.decision)
    const live = query(3)
    assert.equal(live.decision.status, 'ready')
    assert.equal(live.valid(), true)
    session.evict('dust')
    assert.equal(live.valid(), false)
    await session.load(query(4).decision)
    assert.equal(query(5).decision.status, 'ready')
  } finally {
    session.close()
    assert.equal(session.stats().encodedBytes, 0)
  }
})

test('A4.5: independent oblique clipping and +X offline film before tone mapping', () => {
  const grid = { ...source, size: [2, 2, 2], values: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7] }
  const medium = representation.medium(project(grid).read, 'dust')
  // A one-pixel centre lies exactly on the Y and Z faces. Both high cells own it.
  close(medium.image(1, 1)[0], medium.trace({ origin: [0, 1, 1], direction: [1, 0, 0] }).transmission!)
  const film = { width: 2, height: 2, radiance: new Float64Array(12).fill(1) }
  const out = offline.transmit(film, medium)
  for (const [i, tau] of [0.5, 1.3, 0.1, 0.9].entries()) {
    close(out.transmission[i], Math.exp(-tau), 1e-7)
    close(out.radiance[3 * i], out.transmission[i])
  }
  const partial = offline.transmit({ ...film, depthM: [0, 0.5, 1, 1.25] }, medium, [0.5, 0, 0])
  close(partial.transmission[0], 1)
  close(partial.transmission[1], Math.exp(-Math.fround(0.6) * 0.5))
  close(partial.radiance[3], 0.5 + 0.5 * partial.transmission[1])
  close(partial.transmission[3], Math.exp(-Math.fround(0.4) - 0.125))
  assert.equal(
    film.radiance.every((v) => v === 1),
    true,
  )
  assert.throws(() => offline.transmit({ ...film, depthM: [-1, 1, 1, 1] }, medium))
  assert.notDeepEqual(
    offline.displayFilm(out, 1, { curve: 'linear' }),
    offline.displayFilm(out, 1, { curve: 'agx' }),
  )
  close(
    medium.trace({ origin: [0, 0, 0], direction: [1, 1, 1] }).transmission!,
    Math.exp(-Math.sqrt(3) * Math.fround(0.7)),
  )
})

for (const compute of [true, false])
  test('A4.4: cached upload, replacement, loss, capacity and revoke / compute=' + compute, async (t) => {
    const device = createRecordingDevice({ compute })
    const restored = createRecordingDevice({
      compute,
      capabilities: {
        ...device.capabilities,
        limits: { ...device.capabilities.limits, storageBytes: 4096 },
      },
    })
    const first = project()
    let frameData = representation.medium(first.read, 'dust').sampled()
    const renderer = createRenderer({
      device,
      modules: [representation.sampledHost(() => frameData)],
      recover: async () => restored,
    })
    const light = feature(
      'reference.light',
      { category: 'lighting', description: 'Unit background' },
      pass.image('reference.fill', {
        writes: [write('scene.color', { as: 'color', stage: 'lighting' })],
        program: 'fn kernel(id:vec3u)->Out{return Out(vec4f(1.0));}',
      }),
    )
    const document = render.define(
      'medium',
      frame(),
      light,
      representation.fieldProjection(),
      bilinearResolve(),
      simpleToneMap(),
      present(),
    )
    try {
      const view = await renderer.view({
        id: 'volume',
        document,
        world: {
          id: 'test',
          revision: 1,
          meshes: [],
          textures: [],
          surfaces: [],
          instances: [],
          lights: [],
          environment: {},
        },
        camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], near: 0.1, fov: 1 },
        size: [16, 16],
      })
      const tick = () => view.render({ time: 0, delta: 1 / 60 })
      tick()
      assert.equal(view.inspect().metrics['render.sampled.densityBytes'], 4)
      tick()
      assert.equal(view.inspect().metrics['render.sampled.densityBytes'] ?? 0, 0)
      const next = project({ ...source, coefficient: 0.8 }, 2)
      const pinned = representation.medium(next.read, 'dust')
      frameData = pinned.sampled()
      tick()
      assert.equal(view.inspect().metrics['render.sampled.densityBytes'], 4)
      device.lose('field loss')
      await t.waitFor(
        () => {
          assert.equal(renderer.device, restored)
          assert.ok(view.plan)
        },
        { timeout: 10000 },
      )
      tick()
      assert.equal(view.inspect().metrics['render.sampled.densityBytes'], 4)
      close(pinned.image(1, 1)[0], Math.exp(-Math.fround(0.08)))
      const large = project({ ...source, size: [1025, 1, 1], values: Array(1025).fill(0.1) }, 3)
      frameData = representation.medium(large.read, 'dust').sampled()
      restored.clear()
      assert.throws(tick, (e: unknown) => JSON.stringify(e).includes('sampleCapacity'))
      assert.equal(restored.commands.filter((c) => c.kind === 'writeBuffer').length, 0)
      frameData = pinned.sampled()
      tick()
      assert.equal(restored.commands.filter((c) => c.kind === 'present').length, 1)
      next.grant.revoke()
      assert.throws(tick)
      assert.equal(restored.commands.filter((c) => c.kind === 'present').length, 1)
    } finally {
      renderer.dispose()
      device.dispose()
      restored.dispose()
    }
  })
