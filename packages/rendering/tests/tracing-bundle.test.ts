import assert from 'node:assert/strict'
import { test } from 'node:test'
import { memoryFilmStore } from '../src/offline'
import { accumulate, type Work } from '../src/tracing/film'
import { path, readPolicy } from '../src/tracing/policy'
import type { Batch, Dispatch } from '../src/tracing/types'

function output({ tile, guides, first, count }: Batch) {
  const data = new Float32Array(tile.width * tile.height * 16)
  for (let o = 0; o < data.length; o += 16) {
    if (guides) {
      data[o + 3] = tile.x
      data[o + 8] = tile.y
    } else {
      data[o] = first ? count * 0.003 : 1e6
      data[o + 4] = tile.x + count + first / 13
      data[o + 7] = first * first + count
      data[o + 9] = count * 0.002
      data[o + 11] = count
    }
  }
  return data
}

function capture() {
  const groups: Batch[][] = []
  const dispatch: Dispatch = async () => assert.fail('Used single launch')
  dispatch.bundle = async (requests) => {
    groups.push([...requests])
    return requests.map(output)
  }
  return { groups, dispatch }
}

const run = (dispatch: Dispatch, spp: number, work: Work = {}, width = 130) =>
  accumulate(width, 2, 'sum', readPolicy(path(spp)), dispatch, work, 8, { x: 8, y: 11 })

test('one read covers adjacent cropped tiles, preserving each pass and exact compensated film', async () => {
  for (const [spp, perTile] of [
    [1, 2],
    [16, 6],
    [256, 36],
  ]) {
    const { groups, dispatch } = capture()
    const bundled = await run(dispatch, spp)
    const scalar = await run(async (b) => output(b), spp)
    assert.deepEqual(bundled, scalar)
    assert.equal(bundled.film.depth[129], 136)
    assert.equal(bundled.film.instance[0], 11)
    assert.equal(groups.length, Math.ceil((2 * perTile) / 4))
    assert(groups.every((g) => g.length <= 4 && g.every((b) => b.count <= 8)))
    assert.equal(groups.flat().length, perTile * 2)
    if (spp === 16) {
      assert.deepEqual(
        groups
          .flat()
          .slice(0, 6)
          .map((b) => [b.first, b.count]),
        [
          [0, 0],
          [0, 1],
          [1, 1],
          [2, 2],
          [4, 4],
          [8, 8],
        ],
      )
      assert.deepEqual(
        groups[1].map((b) => b.tile.width),
        [128, 128, 2, 2],
      )
    }
  }
})

test('stop at the 16 SPP checkpoint and resume to 256 without scheduling ahead', async () => {
  const { groups, dispatch } = capture()
  const store = memoryFilmStore()
  const stop = new AbortController()
  await assert.rejects(
    run(
      dispatch,
      256,
      {
        store,
        signal: stop.signal,
        onProgress: ({ count }) => {
          if (count === 16) stop.abort()
        },
      },
      1,
    ),
    /no longer active/,
  )
  assert.deepEqual(
    groups.map((g) => g.map((b) => b.count)),
    [
      [0, 1, 1, 2],
      [4, 8],
    ],
  )
  groups.length = 0
  const resumed = await run(dispatch, 256, { store, resume: true }, 1)
  assert.equal(groups[0][1].first, 16)
  assert.equal(resumed.film.paths, 2 * 240)
  const fresh = await run(async (b) => output(b), 256, {}, 1)
  assert.deepEqual({ ...resumed.film, paths: 0 }, { ...fresh.film, paths: 0 })
  groups.length = 0
  const complete = await run(dispatch, 256, { store, resume: true }, 1)
  assert.equal(complete.film.paths, 0)
  assert.deepEqual(
    groups.map((g) => g.map((b) => b.count)),
    [[0]],
  )
})

test('whole-tile deadlines finish before the next tile and resume incomplete work first', async () => {
  const { groups, dispatch } = capture()
  const store = { ...memoryFilmStore(), wholeTiles: true }
  const stop = new AbortController()
  await assert.rejects(
    run(dispatch, 16, {
      store,
      signal: stop.signal,
      onProgress: ({ count }) => {
        if (count === 16) stop.abort()
      },
    }),
    /no longer active/,
  )
  assert(groups.flat().every((b) => b.tile.x === 8))
  groups.length = 0
  const resumed = await run(dispatch, 16, { store, resume: true })
  assert.equal(resumed.film.paths, 2 * 2 * 16)
  assert.equal(groups[0][0].tile.x, 136)
  assert.equal(groups.at(-1)?.[0].tile.x, 8)
  const fresh = await run(async (b) => output(b), 16)
  assert.deepEqual({ ...resumed.film, paths: 0 }, { ...fresh.film, paths: 0 })
})

test('cancellation during read, truncated bundles and invalid guides publish no prefix', async () => {
  for (const cause of ['aborted', 'short', 'guide', 'radiance']) {
    const { dispatch } = capture()
    const stop = new AbortController()
    const store = memoryFilmStore()
    const progress: number[] = []
    dispatch.bundle = async (batches) => {
      const data = batches.map(output)
      if (cause === 'aborted') stop.abort()
      if (cause === 'short') data.pop()
      if (cause === 'guide') data[0][10] = 1
      if (cause === 'radiance') data[1][9] = NaN
      return data
    }
    await assert.rejects(
      run(dispatch, 16, { store, signal: stop.signal, onProgress: ({ count }) => progress.push(count) }),
    )
    assert.deepEqual(progress, [])
    const lease = store.open()
    assert.equal(lease.manifest(), undefined)
    lease.close()
  }
})
