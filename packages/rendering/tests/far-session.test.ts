import { farOcclusion } from '../src/far/session/occlusion'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { far } from '../src/features'
import { render } from '../src'
import {
  createFarSession,
  createRenderer,
  farLimits,
  type SessionOptions,
  type Request,
  type Provider,
  farPageDigest,
} from '../src/host'
import { createDisplayGroup } from '../src/integration'
import { createRecordingDevice } from '../src/backend'
import { fault } from '../src/ir/fault'
import { codeOf } from './host-kit'
import lit from './gpu/geometry-lit.scene'
import type { Result } from '../src/engine'

function take<T>(r: Result<T>) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
const base = render.define(
  'farSample',
  lit.document,
  far.sampling({ id: 'field', seed: 128, spatial: 'blue', temporal: 'fixed', sequence: 'stbn' }),
  far.frame({
    cellM: 128,
    maxLeaf: 512,
    samples: 'field',
    history: 'off',
    transition: 'step',
    frames: 0,
  }),
)
const world = { ...lit.world, instances: lit.world.instances.slice(0, 20) }
const source = { key: 'stbn', revision: 1, manifest: 'stbn.1' }
const empty: Provider = { source, roots: [], read: async () => new Uint8Array() }
const size = [96, 48] as const
function start(opts: SessionOptions = {}, provider = empty, document = base, compute = true) {
  const device = createRecordingDevice({ compute })
  const plan = render.compile(document, device.capabilities)
  assert(plan.far)
  const session = take(createFarSession({ ...plan, far: plan.far }, [provider], farLimits, opts))
  const renderer = createRenderer({ device, modules: [...lit.modules, session.module] })
  const request = (seq = 1): Request => ({
    deviceGeneration: 1,
    time: seq,
    delta: 0,
    seq,
    publication: {
      world: world.id,
      lineage: 'world',
      snapshot: 'first',
      sources: [provider.source],
      stamp: {
        at: 0,
        clock: 'display',
        revision: 1,
        scope: { id: 'w', generation: 1 },
        source: ['stbn'],
      },
    },
    eyes: ['east', 'west'].map((id) => ({
      id,
      kind: 'main',
      camera: lit.camera,
      size,
      cut: false,
      previous: session.previous(id),
    })),
  })
  const open = () =>
    Promise.all(
      ['east', 'west'].map((id) => renderer.view({ world, camera: lit.camera, document, size, id })),
    )
  return { session, device, renderer, request, open }
}

test('T8: preflight validates both views before the encoder, observer authenticates per-view receipts and safe retry', async () => {
  const { session, renderer, device, request, open } = start({
    reserve: () => ({ workBytes: 1, hostBytes: 17 }),
  })
  try {
    const views = await open()
    await assert.rejects(views[0].update({ scale: [2, 3] }), codeOf('render.nativeSize'))
    const lease = take(session.prepare(request(), world))
    assert.equal(session.prepare(request(2), world).ok, false)
    const group = createDisplayGroup(session.hooks)
    const submit = { views, seq: 1, time: 1, delta: 0, lease: lease.id }
    const begin = device.begin.bind(device)
    const submitted: number[] = []
    let rejectAt = 0
    device.begin = (n) => {
      const e = begin(n)
      return {
        ...e,
        submit() {
          submitted.push(n)
          if (submitted.length === rejectAt) throw fault('frameDropped', [], 'reject west')
          e.submit()
        },
      }
    }
    assert.throws(() => views[0].render(submit), codeOf('render.farReceipt'))
    assert.throws(() => group.render({ ...submit, views: [views[0]] }), codeOf('render.farReceipt'))
    assert.throws(
      () => createDisplayGroup({ onAccepted: () => {} }).render(submit),
      codeOf('render.farReceipt'),
    )
    assert.equal(submitted.length, 0)
    // The original scene can have shared cycles. Reject the first west submission.
    device.begin = (n) => {
      const e = begin(n)
      return {
        ...e,
        submit() {
          submitted.push(n)
          if (session.previous('east') !== null && !rejectAt) {
            rejectAt = n
            throw fault('frameDropped', [], 'before B')
          }
          e.submit()
        },
      }
    }
    assert.throws(() => group.render(submit), codeOf('render.displayFrame'))
    assert(session.previous('east'))
    assert.equal(session.previous('west'), null)
    const result = group.render(submit)
    assert.equal(result, group.render(submit))
    assert.equal(session.stats().accepted, result.submissions.length)
    assert.equal(submitted.length, result.submissions.length + 1)
    for (const v of views) {
      const r = result.submissions.find((s) => s.view === v.id)!
      assert.equal(session.previous(v.id), r.submission)
      assert.equal(v.inspect().far?.submission, r.submission)
      assert.equal(session.adopt(lease.id, r).ok, true)
      assert.equal(session.adopt(lease.id, { ...r }).ok, false)
    }
    assert.equal(session.stats().hostBytes, 17)
    const last = result.submissions.at(-1)!.submission
    assert.equal(session.retire(2, last).ok, false)
    assert.equal(session.retire(1, last + 1).ok, false)
    await device.idle()
    take(session.retire(1, last))
    assert.equal(session.stats().hostBytes, 0)
    const next = take(session.prepare(request(2), world))
    session.abort(next.id, 'unknown')
    assert.equal(session.prepare(request(3), world).ok, false)
    session.abort(next.id, 'lost')
    assert.equal(session.stats().hostBytes, 0)
    assert.equal(session.stats().held, 0)
    group.dispose()
  } finally {
    renderer.dispose()
    session.dispose()
  }
})

test('T8: roots cannot become visible mid-frame, stale generation and budget +1 are rejected without leaks', async () => {
  const bytes = new Uint8Array([1, 2, 3, 4])
  const root = {
    source,
    part: 'samples',
    address: 'root',
    bake: '1',
    bytes: 4,
    decodedBytes: 4,
    digest: await farPageDigest(bytes),
  } as const
  const { session, renderer, request } = start(
    {
      reserve: (r) => ({ workBytes: r.seq === 1 ? farLimits.workBytes + 1 : 1, hostBytes: 0 }),
      select: (r, _, lookup) =>
        r.eyes.map((e) => ({
          view: e.id,
          omitted: [],
          needs: [],
          draws: lookup(root)
            ? [
                {
                  owner: 'canopy',
                  node: 'root',
                  form: 'voxel',
                  ref: { batch: 0, slot: 0, generation: 1 },
                  pages: [root],
                  error: [0, 0, 0],
                  status: 'bounded',
                },
              ]
            : [],
        })),
    },
    { source, roots: [root], read: async () => bytes },
  )
  try {
    const first = session.prepare(request(), world)
    assert(!first.ok)
    assert.equal(first.error.code, 'render.farCoverage')
    await session.flush()
    assert.equal(session.stats().resident, 0)
    const over = session.prepare(request(), world)
    assert(!over.ok)
    assert.equal(over.error.code, 'render.executionBudget')
    assert.equal(session.stats().held, 0)
    assert.equal(session.stats().pinned, 0)
    assert.equal(session.prepare({ ...request(2), deviceGeneration: 2 }, world).ok, false)
    const second = take(session.prepare(request(2), world))
    assert.equal(session.stats().pinned, 1)
    assert.equal(second.choices[1].draws.length, 1)
    session.abort(second.id, 'unsubmitted')
    assert.equal(session.stats().pinned, 0)
  } finally {
    session.dispose()
    renderer.dispose()
  }
  assert.equal(session.stats().cacheBytes, 0)
})
for (const compute of [true, false])
  test(
    'T9: optional far visibility binds the current pyramid or falls back to normal depth, compute ' +
      compute,
    async () => {
      const scene = render.define('farVisibility', base, farOcclusion())
      const { session, renderer, request, open, device } = start({}, empty, scene, compute)
      try {
        const views = await open()
        const lease = take(session.prepare(request(), world))
        const group = createDisplayGroup(session.hooks)
        group.render({ views, seq: 1, time: 1, delta: 0, lease: lease.id })
        const compact = views[0].plan.passes.find((p) => p.pass.id === 'far.compact')
        assert.equal(!!compact, compute)
        if (compact)
          assert(compact.reads.some((x) => x.read.resource === 'geometry.pyramid' && !x.read.previous))
        assert(views[0].inspect().far)
        const end = session.complete()
        group.render({
          views,
          seq: 2,
          time: 2,
          delta: 0,
          lease: take(session.prepare(request(2), world)).id,
        })
        take(await end)
        assert.equal(session.stats().held, 1)
        device.lose('test')
        await Promise.resolve()
        assert.equal(session.stats().held, 0)
        group.dispose()
      } finally {
        session.dispose()
        renderer.dispose()
      }
    },
  )
