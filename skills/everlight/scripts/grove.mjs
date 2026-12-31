/** Run from the repository root with node --import tsx skills/everlight/scripts/grove.mjs */
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import * as representation from '@everlight/rendering/representation'
import * as observation from 'everlight-engine/observation'

const survey = { basis: 'plot', band: 'leaf', measure: 'projected', direction: [0, -1, 0] }
const sources = {
  rock: { provides: ['mesh'] },
  scan: { provides: ['points'] },
  mist: { provides: ['density'] },
  ray: { provides: ['ray'] },
  plots: { provides: ['areaSamples'], conditions: { ...survey, direction: survey.direction.join(',') } },
}
const demands = [
  { id: 'surface', requires: ['surfaceHit'], conditions: { geometry: 'triangle' } },
  { id: 'pick', requires: ['sampleId'] },
  { id: 'light', requires: ['transmission'] },
  { id: 'canopy', requires: ['coverage'], conditions: { measure: 'projected' } },
]
const program = representation.compile(
  {
    version: 1,
    subject: 'grove',
    offers: [
      { id: 'brick', from: 'rock', use: 'mesh.brick@1', options: { size: 8 } },
      { id: 'trace', from: ['brick', 'ray'], use: 'mesh.intersect@1', options: {} },
      { id: 'sample', from: ['scan', 'ray'], use: 'points.select@1', options: { mode: 'points' } },
      { id: 'fog', from: ['mist', 'ray'], use: 'voxel.integrate@1', options: { maxM: 8 } },
      { id: 'area', from: 'plots', use: 'statistics.estimate@1', options: { ...survey, id: 'crown' } },
    ],
    demands,
  },
  sources,
  representation.standard,
)

// All consumers see the same candidates. The area estimate cannot supply a leaf ID.
const routes = ['area', 'trace', 'sample', 'fog'].map((offer) => ({ offer }))
const consumers = demands.map(({ id }) => ({ id, demand: id, routes }))
const grant = observation.authorize({
  id: 'grove-survey',
  scope: 'grove',
  generation: 1,
  fields: Object.keys(sources),
  span: [1, 2],
})

export async function observeGrove(x) {
  // Pin immutable manifests. Typed mesh and voxel buffers are fetched on demand.
  const pages = {
    rock: await representation.archive.pack({
      kind: 'mesh',
      value: {
        id: 'rock',
        positions: new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
        indices: new Uint32Array([0, 1, 2]),
      },
    }),
    mist: await representation.archive.pack({
      kind: 'voxel',
      value: representation.voxel.block({
        origin: [-0.5, -0.5, -1],
        size: [1, 1, 2],
        cellM: 1,
        density: [Math.LN2, Math.LN2],
      }),
    }),
  }
  const pinned = observation.pin(
    {
      source: 'live',
      scope: 'grove',
      generation: 1,
      at: 1,
      revision: 1,
      committedThrough: 1,
      values: {
        ray: { origin: [x, 0, 4], direction: [0, 0, -1] },
        rock: pages.rock.entry,
        mist: pages.mist.entry,
        scan: representation.points.block({
          origin: [0, 0, 0],
          stepM: 0,
          samples: [{ id: 'leaf', center: [0, 0, 0], radius: 0.2, color: [0, 1, 0] }],
        }),
        plots: [
          { weight: 3, coverage: 1 },
          { weight: 1, coverage: 0 },
        ],
      },
    },
    grant,
  )
  if (!pinned.ok) throw Error(pinned.error.code)
  const read = pinned.value
  const page = { deviceBytes: 0, decodedBytes: 4096 }
  const budget = { deviceBytes: 0 }
  let stream
  try {
    stream = representation.stream(
      program,
      read,
      { rock: page, mist: page },
      async (id) => pages[id].data,
    )
    const first = stream.query(1, consumers, budget)
    await stream.load(first.decision)
    const result = stream.query(2, consumers, budget)
    if (!result.decision.current) throw Error(result.decision.status)
    return {
      distanceM: result.value('surface')?.distance ?? null,
      sampleId: result.value('pick')?.id ?? null,
      transmission: result.value('light').transmission,
      coverage: representation.statistics.read(result.value('canopy')).coverage,
    }
  } finally {
    stream?.close()
    read.release()
  }
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  console.table(await Promise.all([0, 3].map(async (x) => ({ x, ...(await observeGrove(x)) }))))
}
