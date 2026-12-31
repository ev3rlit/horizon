/** Playwright-only file port. No HTTP server or external network connection.
 * Mount after the catch-all page route. File names are derived from engine keys.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, linkSync, unlinkSync, statfsSync, readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { diskFilmStore } from '@everlight/rendering/offline/node'
import { journal, layout, readTile, stride } from '../../src/tracing/checkpoint.ts'

const hash = /^[0-9a-f]{64}$/
function validate({ key, width, height, spp }) {
  assert(typeof key === 'string' && hash.test(key), 'Invalid film key')
  assert(Number.isSafeInteger(spp) && spp > 0 && spp <= 0xffffffff, 'Invalid SPP')
  assert(
    [width, height].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 16384) &&
      width * height <= 2 ** 25,
    'Invalid film size',
  )
  assert(Number.isSafeInteger(width * height * spp), 'Path count out of range')
}
const file = (dir, hash) => join(dir, hash + '.tile')
function capacity(dir, size) {
  const { bavail, bsize } = statfsSync(dir)
  if (bavail * bsize < size + 64 * 1024 * 1024) throw Error('Insufficient GPU checkpoint capacity')
}
// A review remains independently reopenable even after the production job
// supersedes its own prefixes. Link immutable tiles before the manifest.
async function seed(dir, folder, tiles, key, check) {
  const origin = join(dir, key, '16')
  if (!existsSync(join(origin, 'checkpoint.json'))) return
  const reader = diskFilmStore(origin).open()
  try {
    const saved = await journal(reader, key, tiles, 16, true, check)
    for (const { hash } of saved.rows) {
      if (!hash) continue
      const destination = file(folder, hash)
      if (!existsSync(destination)) linkSync(file(origin, hash), destination)
      else assert.deepEqual(readFileSync(destination), reader.read(hash), 'Conflicting staged tile')
    }
    check()
    linkSync(join(origin, 'checkpoint.json'), join(folder, 'checkpoint.json'))
  } finally {
    reader.close()
  }
}

/** Binary transport used under the test host's exclusive, deadline-bounded GPU lease. */
export async function mountTraceStore(page, directory) {
  const dir = resolve(directory, 'trace-work')
  let active,
    closed = false
  const finished = new Map()
  function release() {
    active?.writer.close()
    active = undefined
  }
  function dispose() {
    closed = true
    release()
  }
  function check() {
    assert(!closed, 'Expired GPU checkpoint host')
  }
  page.once('close', dispose)
  async function open(params) {
    validate(params)
    const { key, width, height, spp } = params
    assert(!active, 'A trace writer is already active')
    const folder = join(dir, key, String(spp))
    const writer = diskFilmStore(folder).open()
    const lease = randomUUID()
    active = { lease, key, writer }
    try {
      const tiles = layout(width, height)
      if (spp > 16 && writer.manifest() === undefined) await seed(dir, folder, tiles, key, check)
      const manifest = writer.manifest()
      const saved = await journal(writer, key, tiles, spp, manifest !== undefined, check)
      check()
      const reusedPaths = saved.rows.reduce(
        (n, row, i) => n + row.count * tiles[i].width * tiles[i].height,
        0,
      )
      const committedTiles = saved.rows.filter((r) => r.count === spp).length
      const remaining = tiles.reduce(
        (n, t, i) => n + (saved.rows[i].count < spp ? t.width * t.height * stride * 4 + 1024 : 0),
        0,
      )
      capacity(folder, remaining)
      Object.assign(active, { saved, tiles, folder, spp })
      return {
        lease,
        manifest,
        checkpoint: {
          key,
          spp,
          reusedPaths,
          committedPaths: reusedPaths,
          committedTiles,
          totalTiles: tiles.length,
          paused: false,
        },
      }
    } catch (error) {
      release()
      throw error
    }
  }
  const routeName = '**/__trace_tiles__/**'
  await page.route(routeName, async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const send = (body) =>
      route.fulfill({
        status: 200,
        contentType: 'application/octet-stream',
        headers: { 'cache-control': 'no-store' },
        body,
      })
    try {
      check()
      assert.equal(url.origin, new URL(page.url()).origin, 'Wrong trace host')
      const [op, token, part, signature] = url.pathname.slice('/__trace_tiles__/'.length).split('/')
      assert.equal(req.method(), 'POST')
      if (op === 'open')
        return await send(JSON.stringify(await open(JSON.parse(req.postDataBuffer().toString()))))
      assert(active && active.lease === token, 'Missing checkpoint lease')
      const { writer, saved, tiles, spp, key, folder } = active
      if (op === 'read') {
        assert(hash.test(part) && saved.rows.some((r) => r.hash === part), 'No tile at that address')
        const data = writer.read(part)
        assert(data, 'Missing checkpoint data')
        return await send(data)
      }
      if (op === 'commit') {
        const id = Number(part)
        assert(
          Number.isInteger(id) && tiles[id] && hash.test(signature) && saved.rows[id].count < spp,
          'Invalid tile request',
        )
        const bytes = req.postDataBuffer()
        const sums = await readTile(bytes, key, id, spp, tiles[id], signature)
        check()
        assert.equal(active?.lease, token, 'Expired checkpoint lease')
        const addedPaths = (spp - saved.rows[id].count) * tiles[id].width * tiles[id].height
        await saved.commit(id, spp, sums)
        const committed = JSON.parse(writer.manifest())
        assert.equal(committed.rows[id].hash, signature)
        return await send(JSON.stringify({ digest: committed.digest, addedPaths }))
      }
      assert.equal(op, 'close')
      if (spp > 16 && saved.rows.every((row) => row.count === spp))
        finished.set(key, { spp, folder, manifest: writer.manifest(), rows: saved.rows })
      release()
      return await send('closed')
    } catch (error) {
      if (!closed) await route.fulfill({ status: 409, body: String(error) })
    }
  })
  return {
    dispose,
    // The caller invokes this ONLY after a verified, atomic frame receipt.
    // Never remove unknown files, review prefixes or interrupted work.
    complete(key, spp) {
      const f = finished.get(key)
      if (!f || f.spp !== spp) return
      const writer = diskFilmStore(f.folder).open()
      try {
        assert.equal(writer.manifest(), f.manifest, 'The completed prefix was replaced')
        unlinkSync(join(f.folder, 'checkpoint.json'))
        for (const row of f.rows) unlinkSync(file(f.folder, row.hash))
        finished.delete(key)
      } finally {
        writer.close()
      }
    },
  }
}
