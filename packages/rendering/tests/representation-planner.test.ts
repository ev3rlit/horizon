import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as observation from 'everlight-engine/observation'
import * as r from '@everlight/rendering/representation'

const grant = observation.authorize({
  id: 'survey',
  scope: 'valley',
  generation: 1,
  fields: ['stone', 'distant', 'scan'],
  span: [0, 20],
})
const pin = observation.pin(
  {
    source: 'live',
    scope: 'valley',
    generation: 1,
    revision: 43,
    at: 4,
    committedThrough: 4,
    values: { stone: 3, distant: 2, scan: 1 },
  },
  grant,
)
assert(pin.ok)
const read = pin.value,
  version = r.version(read)
const fields = ['stone', 'distant', 'scan', 'hidden']
const p = r.compile(
  {
    version: 1,
    subject: 'cliff',
    offers: fields.map((f) => ({ id: f + 'View', from: f, use: 'rock.read@1', options: {} })),
    demands: [
      { id: 'main', requires: ['surfaceHit'], max: { edgePx: 1 } },
      { id: 'all', requires: ['surfaceHit'] },
      { id: 'strict', requires: ['surfaceHit'], max: { edgePx: 0.75 } },
    ],
  },
  Object.fromEntries(
    fields.map((f) => [
      f,
      {
        provides: ['surfaceHit'],
        bounds: { edgeM: { value: f === 'stone' ? 0 : 0.1, proof: 'bound' as const } },
      },
    ]),
  ),
  { 'rock.read@1': r.direct },
)
const budget = { deviceBytes: 10, automatic: true, profile: 'apple', bottleneck: 'gpuMs' as const }
const measure = (gpuMs: number, setupMs = 0) => ({ profile: 'apple', cpuMs: 1, gpuMs, setupMs })
const page = (id: string, bytes: number, ready = true) => [{ id, bytes, ready }]
const proxy = { offer: 'distantView', version, pages: page('p', 3, false), measurement: measure(0.8, 3) }
const original = { offer: 'stoneView', version, pages: page('m', 4), measurement: measure(1) }
const view = { id: 'camera', demand: 'all', routes: [original, proxy] }

test('R2 | actual far projection for the view, explicit recovery instead of a false success', () => {
  const projection = { bounds: { center: [0, 0, -150] as const, radius: 5 }, scale: 1 }
  const plan = (h: number, demand = 'main', ready = true) =>
    r.plan(
      p,
      read,
      [
        {
          ...view,
          demand,
          eye: {
            size: [(h * 16) / 9, h],
            camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], near: 0.1, fov: Math.PI / 3 },
          },
          routes: [
            { ...proxy, projection, pages: page('p', 3) },
            { ...original, projection, pages: page('m', 4, ready) },
          ],
        },
      ],
      budget,
    )
  assert.equal(plan(1080).current?.choices[0].offer, 'distantView')
  assert.equal(plan(2160).current?.choices[0].offer, 'stoneView')
  assert.equal(plan(1080, 'strict').current?.choices[0].offer, 'stoneView')
  const waiting = plan(2160, 'main', false)
  assert.equal(waiting.status, 'waiting')
  assert.equal(waiting.reason, 'quality')
  assert.equal(waiting.needs[0].page.id, 'm')
  const choose = (scale: number, ortho: boolean) => {
    const camera = { position: [0, 0, 0] as const, rotation: [0, 0, 0, 1] as const, near: 0.1 }
    const eye = {
      size: [1920, 1080] as const,
      camera: ortho
        ? { ...camera, projection: 'orthographic' as const, height: 120, far: 200 }
        : { ...camera, fov: Math.PI / 3 },
    }
    const projection = { bounds: { center: [0, 0, -0.15] as const, radius: 0.1 }, scale }
    return r.plan(
      p,
      read,
      [
        {
          ...view,
          demand: 'main',
          eye,
          routes: [
            { ...proxy, projection, pages: page('p', 3) },
            { ...original, projection },
          ],
        },
      ],
      budget,
    ).current?.choices[0].offer
  }
  assert.equal(choose(1, true), 'distantView')
  assert.equal(choose(2, true), 'stoneView')
  assert.equal(choose(1, false), 'stoneView')
})

test('R14 | a resident alternative still incurs setup when replacing a previous selection', () => {
  const choose = (remaining: number, automatic = true) =>
    r.plan(
      p,
      read,
      [
        {
          ...view,
          remaining,
          previous: original.offer,
          routes: [{ ...proxy, pages: page('p', 3) }, original],
        },
      ],
      { ...budget, automatic },
    ).current?.choices[0].offer
  assert.equal(choose(15), original.offer)
  assert.equal(choose(16), proxy.offer)
  assert.equal(choose(16, false), original.offer)
})

test('R14 | measured break-even, unknown costs, simultaneous residency and authority', () => {
  const select = (remaining: number, b = budget, routes: r.Route[] = [original, proxy]) =>
    r.plan(p, read, [{ ...view, routes, remaining }], b)
  assert.deepEqual(select(15).needs, [])
  const next = select(16)
  assert.equal(next.current?.choices[0].offer, original.offer)
  assert.equal(next.needs[0].page.id, 'p')
  assert.equal(next.reason, 'saving')
  assert.equal(next.desired?.cost.deviceBytes, 7)
  for (const alt of [{ automatic: false }, { deviceBytes: 6 }, { profile: 'different' }])
    assert.deepEqual(select(16, { ...budget, ...alt }).needs, [])
  const late = select(16, budget, [
    original,
    { ...proxy, version: { ...version, revision: 42 } },
    { offer: 'hiddenView' },
    { offer: 'scanView', features: ['compute'] },
  ])
  assert.equal(late.rejected.length, 2)
  assert(!JSON.stringify(late).includes('hidden'))
  assert.equal(select(16, budget, [original, { ...proxy, measurement: undefined }]).needs.length, 0)
  assert.throws(() => select(16, budget, [original, { ...proxy, pages: page('m', 3) }]))
})

test('R14/R15 | requests share one prepared upload and expire on the declared boundary', () => {
  const route = {
    ...proxy,
    uploadBytes: 2,
    pages: [{ ...proxy.pages[0], uploadBytes: 4, readBytes: 1 }],
  }
  const rows = ['b', 'a'].map((id, i) => ({
    id,
    demand: 'all',
    deadline: i ? 6 : 7,
    waited: i ? 2 : 3,
    routes: [route],
  }))
  const fits = { ...budget, now: 5, uploadBytes: 8, readBytes: 1 }
  const start = r.plan(p, read, rows, fits)
  assert.equal(start.desired?.cost.uploadBytes, 8)
  assert.equal(start.desired?.cost.readBytes, 1)
  assert.deepEqual(
    start.needs.map((n) => [n.deadline, n.waited, n.users]),
    [[6, 3, ['a', 'b']]],
  )
  assert.equal(r.plan(p, read, rows, { ...fits, uploadBytes: 7 }).status, 'unsatisfied')
  assert.deepEqual(
    r.plan(p, read, rows, { ...fits, now: 6 }).rejected.map((r) => r.reasons),
    [['deadline']],
  )
  assert.equal(
    r.plan(p, read, [{ ...rows[1], routes: [original] }], { ...fits, now: 6 }).status,
    'ready',
  )
})

test('R15 | a shared page fits where locally smallest private pages fail', () => {
  const rows = ['A', 'B'].map((id) => ({
    ...view,
    id,
    routes: [
      { ...original, pages: page(id, 4) },
      { ...proxy, pages: page('both', 6) },
    ],
  }))
  const joint = r.plan(p, read, rows, { deviceBytes: 6 })
  assert.deepEqual(joint.current?.pages, page('both', 6))
  assert.deepEqual(joint, r.plan(p, read, rows.reverse(), { deviceBytes: 6 }))
  const missing = r.plan(
    p,
    read,
    rows.map((row) => ({ ...row, routes: [proxy] })),
    budget,
  )
  assert.deepEqual(
    missing.needs.map((n) => n.users),
    [['A', 'B']],
  )
})

test('R15 | independent exhaustive four-part oracle, cost and count, interrupted search is not infeasibility', () => {
  const rows = ['a', 'b', 'c', 'd'].map((id, i) => ({
    ...view,
    id,
    routes: [
      { ...original, pages: page(id, 3), measurement: measure(i + 1) },
      { ...proxy, pages: page('all', 5), measurement: measure(3) },
      { ...original, offer: 'scanView', pages: page('pair' + (i % 2), 4), measurement: measure(2) },
    ],
  }))
  for (let limit = 4; limit <= 12; limit++) {
    let best = Infinity
    for (let k = 0; k < 81; k++) {
      const routes = rows.map((row, i) => row.routes[Math.floor(k / 3 ** i) % 3])
      const bytes = new Map(routes.map((o) => [o.pages[0].id, o.pages[0].bytes]))
      if ([...bytes.values()].reduce((x, y) => x + y, 0) <= limit)
        best = Math.min(
          best,
          routes.reduce((n, o) => n + o.measurement.gpuMs, 0),
        )
    }
    const result = r.plan(p, read, rows, { ...budget, deviceBytes: limit })
    assert.equal(result.current?.cost.gpuMs ?? Infinity, best)
    assert.equal(result.truncated, false)
  }
  assert.equal(
    r.plan(p, read, [...rows, { ...rows[0], id: 'e' }], { deviceBytes: 0, searchLimit: 81 }).status,
    'searchLimit',
  )
})
