import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { PNG } from 'pngjs'
import { reference } from './p2-reference.mts'

const read = (path) => readFileSync(new URL(path, import.meta.url))
const near = (a, b, epsilon = 1e-12) => assert.ok(Math.abs(a - b) <= epsilon, String(a) + ' vs ' + b)
const vertices = [
  ['-X', '+Z'],
  ['+X', '+Z'],
  ['+X', '-Z'],
  ['-X', '-Z'],
].map(([x, z]) => ['plate', 'vertex', x, '+Y', z])
function verify(rows, stats) {
  assert.equal(rows.length, stats.count)
  assert.equal(stats.components.length, 4)
  for (const [i, limit] of [1 / 255, 1 / 255, 1e-5, 1e-5].entries()) {
    const errors = rows.map(({ gpu, rgba }) => Math.abs(gpu[i] - rgba[i]))
    const max = Math.max(...errors)
    assert.ok(max <= limit)
    const { worst, mean, count, max: reported } = stats.components[i]
    near(reported, max)
    near(mean, errors.reduce((s, e) => s + e, 0) / rows.length)
    assert.equal(count, rows.length)
    assert.equal(worst, rows[errors.indexOf(max)].key)
  }
}
test('B03 source corners, camera ray and linear samples agree with both devices in all 256 rows', () => {
  const expected = [...reference()],
    all = []
  let overall
  for (const api of ['webgl2', 'webgpu'])
    for (const seed of [42, 43]) {
      const base = '../measurements/b03/' + api + '-' + seed + '/'
      const report = JSON.parse(read(base + 'report.json'))
      assert.deepEqual(
        [report.api, report.seed, report.inputs.length, report.frames.length],
        [api, seed, 2, 2],
      )
      const run = []
      for (const pose of [0, 1]) {
        const f = report.frames[pose],
          input = report.inputs[pose]
        assert.deepEqual(
          [
            input.seed,
            input.source.seed,
            input.pose,
            input.revision,
            f.pose,
            f.frame,
            f.revision,
            f.world,
            f.rows.length,
          ],
          [seed, seed, pose, pose, pose, pose, pose, 'corridor-' + seed, 32],
        )
        assert.deepEqual(f.camera.position, [40, 52, 3])
        near(f.camera.rotation[0], -Math.SQRT1_2)
        near(f.camera.rotation[3], Math.SQRT1_2)
        near(f.camera.fov, 2 * Math.atan(0.5))
        near(f.camera.near, 0.1)
        const bytes = read(base + 'pose-' + pose + '.png')
        assert.equal(createHash('sha256').update(bytes).digest('hex'), f.sha256)
        const { width, height } = PNG.sync.read(bytes)
        assert.deepEqual([width, height], [1280, 720])
        for (const r of f.rows) {
          const e = expected[all.length],
            [i] = e.texel,
            tri = e.corners[1] === 1 ? 4 : 5
          const placement = input.source.program.compose.find((c) => c.options.id === e.part).options
          assert.deepEqual(placement.input, 'plate')
          assert.deepEqual(placement.position, [10 * i + 5, pose * 0.5, 3])
          near(placement.rotation[0], -pose * Math.atan2(3, 4))
          for (const k of ['seed', 'pose', 'part', 'face', 'id', 'texel', 'pixel'])
            assert.deepEqual(r[k], e[k])
          for (const k of ['local', 'world', 'weights', 'rgba']) {
            assert.equal(r[k].length, e[k].length)
            e[k].forEach((v, j) => near(v, r[k][j]))
          }
          assert.deepEqual(
            r.corners,
            e.corners.map((j) => [e.face, vertices[j], vertices[(j + 1) % 4]]),
          )
          assert.deepEqual(
            r.vertices,
            e.corners.map((j) => 8 + j),
          )
          assert.deepEqual([r.instance, r.triangle, r.revision], ['draw' + i, tri, pose])
          assert.deepEqual(r.identity, [i + 1, tri + 1, i + 1, 1 + 2 * (seed - 42) + 5 * pose])
          near(r.depth, e.centreDepth, 1e-6)
          assert.equal(r.gpu.length, 4)
          assert.equal(r.gpu[1] >= 0.5, e.id === 'A')
          const row = { ...r, key: [api, seed, pose, e.part, e.id].join('/') }
          run.push(row)
          all.push(row)
        }
      }
      verify(run, report.stats)
      overall = report.overall
    }
  assert.equal(all.length, 256)
  verify(all, overall)
})
test('B01 movement and seam images from both backends have the same silhouette and at most one RGB8 step of error', () => {
  for (const model of ['crate', 'uv'])
    for (const view of ['still', 'orbit', 'move']) {
      const [a, b] = ['webgl2', 'webgpu'].map((api) =>
        PNG.sync.read(read('p1/' + api + '/' + model + '-' + view + '.png')),
      )
      assert.deepEqual([a.width, a.height], [1280, 720])
      assert.equal(a.data.length, b.data.length)
      let delta = 0
      for (let j = 0; j < a.data.length; j++) delta += Math.abs(a.data[j] - b.data[j])
      assert.ok(delta <= (model === 'uv' ? 1 : 0))
    }
})
