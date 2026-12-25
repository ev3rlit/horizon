import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PNG } from 'pngjs'

// Read the public artifact with a PNG decoder, without importing the baker.
// A D8 receiver and its full upstream count must survive a file boundary.
async function inspect(world) {
  const dir = await mkdtemp(join(tmpdir(), 'everlight-tiles-'))
  try {
    const side = 384,
      n = 3,
      size = side / n,
      stored = size + 2
    const input = 'examples/studio/worlds/' + world + '.json'
    const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
    const get = async (tiles) => {
      const out = join(dir, 'maps-' + tiles)
      execFileSync(
        process.execPath,
        [
          'examples/studio/scripts/bake-masks.mjs',
          input,
          out,
          '--tiles=' + tiles,
          '--side=' + side,
          '--span=3072',
        ],
        { stdio: 'pipe' },
      )
      const manifest = JSON.parse(await readFile(join(out, 'manifest.json')))
      assert.equal(manifest.worldSha256, sha(await readFile(input)))
      assert.deepEqual(
        await readFile(join(out, 'NOTICE.txt')),
        await readFile('examples/studio/worlds/relief/NOTICE.txt'),
      )
      return {
        manifest,
        read: async ({ file, sha256 }, width) => {
          const bytes = await readFile(join(out, file))
          assert.equal(sha(bytes), sha256)
          const p = PNG.sync.read(bytes, { skipRescale: true })
          assert.deepEqual([p.depth, p.colorType, p.width, p.height], [16, 0, width, width])
          return p.data
        },
      }
    }
    const one = await get(1),
      split = await get(n)
    const a = one.manifest,
      b = split.manifest
    assert.equal(a.version, 1)
    assert.equal(b.version, 2)
    for (const key of [
      'world',
      'spacing',
      'axes',
      'firstCenter',
      'heading',
      'span',
      'side',
      'format',
      'elevation',
    ])
      assert.deepEqual(a[key], b[key])
    assert.deepEqual(b.layout, { tiles: n, interior: size, halo: 1, stored, edge: 'clamp' })
    assert.equal(Object.keys(b.channels).length, 7)
    const clamp = (v) => Math.max(0, Math.min(side - 1, v))
    const fields = {}
    for (const [id, { file, sha256, ...scale }] of Object.entries(a.channels)) {
      const raster = await one.read({ file, sha256 }, side)
      const { tiles, ...tiledScale } = b.channels[id]
      assert.deepEqual(tiledScale, scale)
      assert.equal(tiles.length, n * n)
      const seen = new Set()
      const assembled = (fields[id] = new Uint16Array(side * side))
      for (const tile of tiles) {
        const { row, column, left, top } = tile
        assert.ok(row >= 0 && row < n && column >= 0 && column < n)
        assert.deepEqual([left, top], [column * size, row * size])
        seen.add(row * n + column)
        const p = await split.read(tile, stored)
        for (let y = -1; y <= size; y++)
          for (let x = -1; x <= size; x++) {
            const index = clamp(top + y) * side + clamp(left + x)
            const code = p[((y + 1) * stored + x + 1) * 4]
            assert.equal(code, raster[index * 4])
            if (y >= 0 && y < size && x >= 0 && x < size) assembled[index] = code
          }
      }
      assert.equal(seen.size, n * n)
    }

    // Independent topological reduction, using only the exported direction codes.
    const delta = [0, -side, 1 - side, 1, 1 + side, side, side - 1, -1, -1 - side]
    const total = side * side
    const incoming = new Uint8Array(total)
    const counts = new Uint32Array(total).fill(1),
      queue = []
    const tileOf = (i) => Math.floor(i / side / size) * n + Math.floor((i % side) / size)
    let crossings = 0
    for (let i = 0; i < total; i++) {
      const d = fields.downstream[i]
      if (!d) continue
      const j = i + delta[d]
      assert.ok(j >= 0 && j < total && Math.abs((j % side) - (i % side)) <= 1)
      if (tileOf(i) !== tileOf(j)) crossings++
      incoming[j]++
    }
    for (let i = 0; i < total; i++) if (!incoming[i]) queue.push(i)
    for (const i of queue) {
      const d = fields.downstream[i]
      if (!d) continue
      const j = i + delta[d]
      counts[j] += counts[i]
      if (--incoming[j] === 0) queue.push(j)
    }
    assert.equal(queue.length, total)
    assert.ok(crossings > 0)
    const { offset, step } = b.channels.accumulation
    for (let i = 0; i < total; i++)
      assert.ok(
        Math.abs(Math.log2(counts[i]) - (offset + step * fields.accumulation[i])) <= step / 2 + 1e-10,
      )
    console.log(world, {
      tiles: n * n * 7,
      samples: stored ** 2 * n * n * 7,
      crossings,
      accumulation: total,
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

for (const world of ['06-namib', '05-landmannalaugar']) await inspect(world)
