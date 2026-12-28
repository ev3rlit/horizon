import { test } from 'node:test'
import assert from 'node:assert/strict'
import { farDepthProof, farHierarchy, type Request, type Eye, type FarDirectory } from '../src/host'
import { camera, world, codeOf } from './host-kit'

const eye: Eye = { id: 'east', kind: 'main', camera, size: [65, 33], cut: false, previous: null }
const source = { key: 'stand', manifest: 'pine', revision: 1 }
const request: Request = {
  seq: 5,
  deviceGeneration: 1,
  eyes: [eye],
  time: 3,
  delta: 0,
  publication: {
    world: 'r',
    lineage: 'origin',
    snapshot: 'v1',
    sources: [source],
    stamp: { scope: { id: 'w', generation: 1 }, source: ['trees'], clock: 'tree', revision: 1, at: 0 },
  },
}
const payload = { form: 'original' as const, pages: ['leaves'], errorM: 0, areaDelta: 0, lightDelta: 0 }
const child = { id: 'leaf', count: 1, radius: 0.6, center: [0, 0, 0] as const, candidates: [payload] }
const parent = { ...child, radius: 1, id: 'stand', candidates: [], children: [child] }
const directory: FarDirectory = {
  owner: 'grove',
  source,
  roots: [parent],
  policy: { errorPx: 0.5, maxLightDelta: 0.02, maxCoverDelta: 0.03 },
  pages: new Map([
    [
      'leaves',
      {
        source,
        part: 'mesh',
        address: 'x',
        bake: 'b',
        bytes: 1,
        decodedBytes: 1,
        digest: '0'.repeat(64),
      },
    ],
  ]),
}
test('T1: same-frame proof hides a whole range, keeps partial coverage, near intersections, ties and stale evidence', () => {
  const mask = new Uint8Array(65 * 33).fill(1)
  const depth = new Float32Array(mask.length).fill(0.5)
  const visibility = farDepthProof(request, eye, depth, mask)
  const { select } = farHierarchy([{ ...directory, visibility }])
  let reads = 0
  const choose = (r: Request) =>
    select!(r, world(), () => {
      reads++
      return new Uint8Array(1)
    })[0]
  const hidden = choose(request)
  assert.equal(hidden.draws.length, 0)
  assert.deepEqual(hidden.hierarchy, {
    original: 1,
    visited: 1,
    represented: 0,
    aggregate: 0,
    occluded: 1,
  })
  assert.equal(reads, 0)
  assert.equal(choose({ ...request, seq: 6 }).draws.length, 1)
  assert.equal(choose({ ...request, eyes: [{ ...eye, id: 'west' }] }).draws.length, 1)
  assert.equal(reads, 2)
  assert(!visibility(request, eye).occluded({ ...parent, center: [0, 0, 9.5] }))
  mask[16 * 65 + 32] = 0
  assert(!farDepthProof(request, eye, depth, mask)(request, eye).occluded(parent))
  mask.fill(1)
  depth.fill(0.1 / 9)
  assert(!farDepthProof(request, eye, depth, mask)(request, eye).occluded(parent))
  assert.throws(
    () => farHierarchy([{ ...directory, roots: [parent, child] }]),
    codeOf('render.farOwnership'),
  )
})
