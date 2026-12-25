import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PNG } from 'pngjs'

// Independently read the CLI output without using the engine or Studio's
// formatters. The two cameras sit at the centre of their requested regions.
export async function verifyExport(name, span, heading, fields, route) {
  const temp = await mkdtemp(join(tmpdir(), 'everlight-masks-'))
  try {
    const input = 'examples/studio/worlds/' + name + '.json'
    const folder = join(temp, 'bake')
    const args = ['examples/studio/scripts/bake-masks.mjs', input, folder, '--span=' + span]
    const bake = () => execFileSync(process.execPath, args, { stdio: 'pipe' })
    bake()
    assert.throws(bake, /이미 존재하는 경로/)
    const read = (file) => readFile(join(folder, file))
    const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
    const source = await readFile(input)
    const meta = JSON.parse(await read('manifest.json'))
    assert.equal(meta.worldSha256, digest(source))
    assert.deepEqual(
      await read('NOTICE.txt'),
      await readFile('examples/studio/worlds/relief/NOTICE.txt'),
    )
    const { side, channels, spacing } = meta
    assert.deepEqual([side, spacing, meta.heading], [384, span / 384, heading])
    const [x, , z] = JSON.parse(source).camera[0].eye
    for (const [k, centre] of [x, z].entries())
      assert.ok(Math.abs(meta.firstCenter[k] + ((side - 1) * spacing) / 2 - centre) < 1e-8)
    const decoded = {}
    for (const [id, channel] of Object.entries(channels)) {
      const bytes = await read(channel.file)
      assert.equal(digest(bytes), channel.sha256)
      const png = PNG.sync.read(bytes, { skipRescale: true })
      assert.deepEqual([png.width, png.height, png.depth, png.colorType], [side, side, 16, 0])
      const code = (x, y) => png.data[(Math.floor(y) * side + Math.floor(x)) * 4]
      if (id === 'downstream') {
        // Match every visible segment including its last sink to the file.
        const delta = [0, -side, 1 - side, 1, 1 + side, side, side - 1, -1, -1 - side]
        for (const [i, [a, b]] of route.entries()) {
          const [c, d] = route[i + 1] ?? [a, b]
          assert.equal(delta[code(a, b)], c - a + (d - b) * side)
        }
      } else {
        const value = channel.offset + code(side / 2, side / 2) * channel.step
        decoded[id] = id === 'accumulation' ? Math.round(2 ** value) : value
      }
    }
    assert.equal(Object.keys(channels).length, 7)
    assert.ok(Number.isFinite(decoded.heights))
    for (const [id, tolerance] of Object.entries({
      slope: 0.05,
      aspect: 0.5,
      laplacian: 0.0005,
      exposure: 0.0005,
      accumulation: 0,
    })) {
      const displayed = parseFloat(fields[id].value.replaceAll(',', ''))
      assert.ok(Math.abs(decoded[id] - displayed) <= tolerance + channels[id].step / 2, id)
    }
    return decoded
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
