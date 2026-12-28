import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boxMesh } from '../src/scene/meshes'
import {
  partition,
  choose,
  rebase,
  spaceProjection,
  assetForest,
  assetCut,
  applySplits,
  clusterPage,
  bakeProxy,
  rankRequests,
  type SpaceNode,
  type SpaceEye,
} from '../src/far/space'
import type { Instance } from '../src/scene/types'
const eye: SpaceEye = {
  camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], near: 0.1, fov: Math.PI / 3 },
  size: [1920, 1080],
}
const policy = { errorPx: 0.75, maxCoverDelta: 0.02, maxLightDelta: 0.03 }
const row = (id: string, x = 0): Instance => ({
  id,
  mesh: 'oak',
  surface: 'bark',
  position: [x, 0, -100],
})
const leaf = (id: string): SpaceNode => ({
  id,
  center: [0, 0, -100],
  radius: 2,
  count: 1,
  candidates: [{ form: 'original', errorM: 0, areaDelta: 0, lightDelta: 0, pages: [id] }],
})
const branch: SpaceNode = {
  ...leaf('p'),
  count: 2,
  children: [leaf('a'), leaf('b')],
  candidates: [{ form: 'voxel', errorM: 1, areaDelta: 0, lightDelta: 0, pages: ['p'] }],
}
test('T1 signed cells, coincident births, deterministic non-overlapping ownership', () => {
  const rows = [row('a', -128), row('b', 0.1), ...Array.from({ length: 24 }, (_, i) => row(String(i)))]
  const bake = (instances: Instance[]) =>
    partition(instances, { maxLeaf: 5, cellM: 128, radius: () => 2 })
  const a = bake(rows)
  assert.deepEqual(a, bake(rows.reverse()))
  assert.ok([...a.leaves.values()].every((g) => g.length <= 5))
  assert.equal(new Set([...a.leaves.values()].flat().map((i) => i.id)).size, rows.length)
  assert.throws(() => bake([row('x'), row('x')]))
})
test('T1 current occlusion avoids every descendant read and visit, missing sibling retains a complete parent', () => {
  for (const scale of [1, 10]) {
    const hidden = {
      ...branch,
      count: 2 * scale,
      children: Array.from({ length: 2 * scale }, (_, i) => leaf(String(i))),
    }
    const r = choose([hidden], eye, policy, {
      occluded: () => true,
      resident: () => assert.fail('read under occlusion'),
    })
    assert.deepEqual([r.visited, r.needs, r.draws], [1, [], []])
  }
  const r = choose([branch], eye, policy, { resident: (p) => p !== 'b' })
  assert.deepEqual(r.needs, ['b'])
  assert.deepEqual(
    r.draws.map((d) => [d.node.id, d.status]),
    [['p', 'overLimit']],
  )
  assert.deepEqual([...r.history.keys()], ['p'])
  assert.throws(() =>
    choose([branch], eye, { ...policy, protect: 'individual' }, { resident: (p) => p !== 'b' }),
  )
  const full = choose([branch], eye, policy)
  assert.deepEqual(
    full.draws.map((d) => d.node.id),
    ['a', 'b'],
  )
  const relax = (previous: typeof r.history) =>
    choose([branch], eye, { ...policy, errorPx: 100 }, { previous })
  const pending = relax(full.history)
  assert.deepEqual(pending.draws, full.draws)
  assert.equal(relax(pending.history).draws[0].node.id, 'p')
})
test('SSE uses native pixels, not distance. Camera origin shifts retain the local point.', () => {
  const sample = (view: SpaceEye) => spaceProjection(view)(branch).errorPx(1)
  assert.equal(sample({ ...eye, size: [3840, 2160] }), 2 * sample(eye))
  assert.equal(spaceProjection(eye)({ ...branch, center: [0, 0, -1] }).errorPx(0.1), Infinity)
  assert.deepEqual(rebase([32000.125, 0, 0], [31999, 0, 0], [32000, 0, 0]), {
    current: [0.125, 0, 0],
    previous: [1.125, 0, 0],
  })
})
test('T1 4096 placements reference 31 shared nodes. Child failure rolls back the sibling.', () => {
  const name = (k: number) => (k === 0 ? 'oak' : 'oak' + k)
  const pages = Array.from({ length: 31 }, (_, k) => ({
    id: name(k),
    center: [0, 0, 0] as const,
    radius: 1,
    error: k < 15 ? 2 : 0,
    children: k < 15 ? [name(2 * k + 1), name(2 * k + 2)] : [],
    triangles: 12,
    hash: 1,
    bytes: 16,
  }))
  const f = assetForest(
    [{ id: 'oak', root: 'oak', pages }],
    Array.from({ length: 4096 }, (_, i) => row(String(i))),
  )
  assert.equal(f.pages.length, 31)
  assert.equal(f.roots.length, 4096)
  assert.deepEqual(
    assetCut(f, 2048, eye, 0.75, (id) => id !== 'oak2'),
    { selected: [0], needs: ['oak2'], overLimit: ['oak'], visited: 1 },
  )
  assert.equal(assetCut(f, 4095, eye, 0.75, () => true).selected.length, 16)
  const ranked = rankRequests([
    { page: 'a', view: 'B', priority: 'predict', score: 2 },
    { page: 'b', view: 'A', priority: 'visible', score: 3 },
    { page: 'a', view: 'A', priority: 'ancestor', score: 1 },
  ])
  assert.deepEqual(
    ranked.map((r) => [r.page, r.views.size]),
    [
      ['a', 2],
      ['b', 1],
    ],
  )
})
test('cluster roundtrip, fallback, reversible split order and aggregate owner transfer', () => {
  const mesh = boxMesh('oak')
  const { clusters } = clusterPage(mesh, 6)
  assert.deepEqual(
    clusters.flatMap((c) => Array.from(c.indices, (k) => c.vertices[k])),
    [...mesh.indices],
  )
  assert.equal(clusterPage(mesh, 6, 1).fallback, mesh)
  const split = { sequence: 0, at: 0, before: [], after: Array.from(mesh.indices.slice(0, 3)) }
  const base = { ...mesh, indices: mesh.indices.slice(3) }
  assert.throws(() => applySplits(base, [{ ...split, sequence: 1 }]))
  assert.deepEqual(applySplits(base, [split]).indices, mesh.indices)
  const proxy = bakeProxy('grove', [0, 0, -100], [row('a'), row('b', 4)], new Map([['oak', mesh]]))
  assert.equal(proxy.mesh.indices.length, 2 * mesh.indices.length)
  assert.deepEqual(proxy.owners, ['a', 'b'])
})
test('budgeted parent preserves violations and cannot suppress a range without its own representation', () => {
  const r = choose([branch], eye, policy, { refine: () => false })
  assert.equal(r.visited, 1)
  assert.equal(r.draws[0].status, 'overLimit')
  assert.equal(r.draws[0].node.count, 2)
  const s = choose([{ ...branch, candidates: [] }], eye, policy, { refine: () => false })
  assert.equal(s.draws.length, 2)
  const near = choose(
    [{ ...branch, center: [0, 0, -1], candidates: [{ ...branch.candidates[0], form: 'proxy' }] }],
    eye,
    policy,
    { refine: () => false },
  )
  assert.equal(near.draws[0].error[0], Number.MAX_VALUE)
  assert.equal(near.draws[0].status, 'overLimit')
})
