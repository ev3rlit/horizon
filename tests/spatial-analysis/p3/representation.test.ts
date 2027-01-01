import assert from 'node:assert/strict'
import test from 'node:test'
import { results } from '../coverage.js'
import * as observation from 'everlight-engine/observation'
import { domains } from 'everlight-engine/observation/analysis'
import { analysis, compile, points, standard, version } from '@everlight/rendering/representation'

const direction = [0, 0, -1] as const
const rays = [0.25, 0.75, 1.25].map((x) => ({ origin: [x, 0.4, 1] as const, direction }))
const mesh = {
  key: 'patch',
  positions: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [1, 1, 0],
  ],
  corners: [0, 1, 2, 1, 3, 2],
}
const surface = domains.surface(mesh, { unit: 'm', rays })
const cloud = points.block({
  origin: [0, 0, 0],
  stepM: 0,
  samples: rays.slice(0, 2).map(({ origin }, i) => ({
    id: 'spot' + i,
    sourceId: 'patch',
    center: [origin[0], origin[1], 0],
    color: [1, 1, 1],
    radius: 0.2,
    radii: [0.2, 0.2],
    normal: [0, 0, 1],
    tangent: [1, 0, 0],
  })),
})
const weights = [1, 2, 1]
const domain = { basis: 'world', measure: 'projected-m2', band: 'finite-rays', direction }
const conditions = { ...domain, direction: direction.join(','), support: 'strip-0' }
const comparison = { demand: 'survey', reference: { offer: 'faces' }, candidate: { offer: 'spots' } }
function fixture(
  options: {
    proof?: 'bound' | 'estimate'
    measure?: string
    mass?: number
    loss?: number
    hole?: boolean
  } = {},
) {
  const world = {
    mesh,
    cloud,
    ray: rays[0],
    meshSamples: surface.rays!.map((hit, i) => ({
      weight: weights[i],
      coverage: Number(hit.silhouette),
    })),
    surfels: rays.map((ray, i) => ({
      weight: (options.mass ?? 1) * weights[i],
      coverage: Number((!options.hole || i !== 0) && !!points.surface(cloud, ray)),
    })),
  }
  const before = structuredClone(world)
  const stamp = { scope: 'scene', generation: 4 }
  const grant = observation.authorize({
    id: 'survey',
    ...stamp,
    fields: Object.keys(world),
    span: [0, 10],
  })
  const result = observation.pin(
    { source: 'live', ...stamp, revision: 12, at: 3, committedThrough: 3, values: world },
    grant,
  )
  assert(result.ok)
  const measure = options.measure ?? domain.measure
  const program = compile(
    {
      version: 1,
      subject: 'panel',
      offers: [
        {
          id: 'faces',
          from: 'meshSamples',
          use: 'statistics.estimate@1',
          options: { id: 'meshArea', ...domain },
        },
        {
          id: 'spots',
          from: 'surfels',
          use: 'statistics.estimate@1',
          options: { id: 'pointArea', ...domain, measure },
        },
        { id: 'exact', from: 'mesh', use: 'source.direct@1', options: {} },
        { id: 'raw', from: 'cloud', use: 'source.direct@1', options: {} },
        { id: 'hit', from: ['cloud', 'ray'], use: 'points.select@1', options: { mode: 'surfels' } },
      ],
      demands: [
        { id: 'survey', requires: ['coverage'], conditions, max: { coverageAbs: 0.25 } },
        ...['topology', 'sampleId', 'sourceId', 'surfaceHit'].map((id) => ({ id, requires: [id] })),
      ],
    },
    {
      mesh: { provides: ['mesh', 'topology'] },
      cloud: { provides: ['points', 'frame', 'sourceId'] },
      ray: { provides: ['ray'] },
      meshSamples: {
        provides: ['areaSamples', 'topology', 'face'],
        conditions,
        bounds: { coverageAbs: { value: 0, proof: 'bound' } },
      },
      surfels: {
        provides: ['areaSamples', 'sampleId', 'surfaceHit'],
        conditions: { ...conditions, measure },
        bounds: { coverageAbs: { value: options.loss ?? 0, proof: options.proof ?? 'bound' } },
      },
    },
    standard,
  )
  return { world, before, grant, read: result.value, program }
}

test('A27 / same finite area measure / mesh and surfels preserve coverage with a certified change interval', (t) => {
  for (const hole of [false, true]) {
    const f = fixture({ hole, loss: hole ? 0.25 : 0 })
    const r = analysis.compareCoverage(f.program, f.read, comparison)
    assert.equal(r.state, 'ok')
    assert.equal(r.reference, 0.75)
    assert.equal(r.mass, 4)
    assert.equal(r.candidate, hole ? 0.5 : 0.75)
    assert.equal(r.delta, hole ? -0.25 : 0)
    assert.deepEqual(r.interval, hole ? [-0.5, 0] : [0, 0])
    results(t)(
      'Representation Error|Cross-representation Evaluation',
      'projected m², reference fraction, candidate fraction, signed change, bounds',
      [r.mass, r.reference, r.candidate, r.delta, ...r.interval],
      hole ? [4, 0.75, 0.5, -0.25, -0.5, 0] : [4, 0.75, 0.75, 0, 0, 0],
    )
    assert(r.entries.every((e) => e.version.revision === 12))
    assert.deepEqual(f.world, f.before)
    f.read.release()
  }
})

test('A27 / original identity, surface hit and mesh connectivity / pull precise offers without changing the world', (t) => {
  const { program, read, world, before, grant } = fixture()
  for (const demand of ['sampleId', 'sourceId', 'surfaceHit', 'topology']) {
    const coarse = { offer: demand === 'topology' ? 'faces' : 'spots' }
    const fine = { offer: demand === 'topology' ? 'exact' : demand === 'sourceId' ? 'raw' : 'hit' }
    const unavailable = analysis.reobserve(program, read, { demand, routes: [coarse] })
    assert.equal(unavailable.state, 'need')
    assert(unavailable.entries[0].supply.lost?.includes(demand))
    assert.deepEqual(unavailable.decision.rejected[0].reasons, [{ kind: 'lost', key: demand }])
    const found = analysis.reobserve(program, read, { demand, routes: [coarse, fine] })
    assert.equal(found.state, 'ok')
    assert.equal(found.offer, fine.offer)
    results(t)(
      'Virtualized Representation',
      'demand, lost, coarse state, precise state, chosen offer',
      [
        demand,
        unavailable.entries[0].supply.lost?.includes(demand) ?? false,
        unavailable.state,
        found.state,
        found.offer,
      ],
      [demand, true, 'need', 'ok', fine.offer],
    )
    if (demand === 'topology') assert.deepEqual(found.value, mesh)
    else if (demand === 'sourceId') assert.deepEqual(found.value, cloud)
    else assert.deepEqual(found.value, points.surface(cloud, rays[0]))
  }
  const stale = analysis.reobserve(program, read, {
    demand: 'sampleId',
    routes: [{ offer: 'hit', version: { ...version(read), revision: 11 } }],
  })
  assert.equal(stale.state, 'need')
  assert.deepEqual(stale.decision.rejected[0].reasons, ['revision'])
  assert.equal(stale.entries[0].version.revision, 11)
  grant.revoke()
  assert.throws(() => analysis.compareCoverage(program, read, comparison))
  assert.deepEqual(world, before)
})

test('A27 / estimates, excessive error, different measure and different support / refuse a numeric comparison', () => {
  for (const [options, kind] of [
    [{ proof: 'estimate' }, 'estimate'],
    [{ loss: 0.26 }, 'limit'],
    [{ measure: 'screen-px' }, 'condition'],
    [{ mass: 2 }, 'support'],
  ] as const) {
    const { program, read } = fixture(options)
    const out = analysis.compareCoverage(program, read, comparison)
    assert.equal(out.state, 'need')
    if (kind === 'support') assert.equal(out.reason, 'support')
    else
      assert.deepEqual(
        out.decision.rejected[0].reasons.map((r) => (typeof r === 'string' ? r : r.kind)),
        [kind],
      )
    assert.equal('delta' in out, false)
    read.release()
  }
})
