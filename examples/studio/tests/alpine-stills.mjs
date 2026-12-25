// 2.40:1 production frames. Read the canvas on the same tick as draw.
// Do not combine this with a timing run.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { onLandscape } from './landscape-host.mjs'
import { digest, positive } from './landscape-metrics.mjs'
import { alpineCase, sites } from './alpine-cases.mjs'

const out = process.env.OUT ?? 'artifacts/alpine-stills'
const width = positive('WIDTH', 3840, 960, 7680)
const settings = { width, height: Math.round(width / 2.4), gl: process.env.GL === '1' }
await mkdir(out, { recursive: true })
const [swiss, norway] = sites
const frames = [
  [swiss, [0, 'heath', 'wild', 'cushion', 'underleaf', 'ridge', 'pass', 'horizon', 396, 720]],
  [norway, [0, 'reach', 'trail', 'stones', 'pass', 'wall', 186, 516, 720]],
  ['rainline', [0, 'wind', 'rise']],
  ['05-landmannalaugar', [0, 156, 'shelter', 'moss', 'horizon']],
]
await onLandscape(settings, async ({ page, system, device, load, errors }) => {
  const shots = {}
  for (const [id, keys] of frames) {
    const file =
      (id === 'rainline' ? 'docs/references/worlds/' : 'examples/studio/worlds/') + id + '.json'
    const bytes = await readFile(file)
    const world = JSON.parse(bytes)
    assert.equal(world.render.resolution, 1)
    await load(world)
    async function capture(mode, keys) {
      for (const key of keys) {
        const { image, ...info } = await page.evaluate((k) => go.snapshot(k), key)
        const data = Buffer.from(image, 'base64')
        assert.equal(data.readUInt32BE(16), width)
        assert.equal(data.readUInt32BE(20), settings.height)
        assert.ok(info.clearance > 0.2)
        if (mode !== 'hybrid') {
          const original = shots[id + '-hybrid-' + key + '.png']
          assert.equal(info.seconds, original.seconds)
          assert.deepEqual(info.pose, original.pose)
        }
        const name = id + '-' + mode + '-' + key + '.png'
        await writeFile(join(out, name), data)
        shots[name] = { file, documentSha256: digest(bytes), key, mode, ...info, sha256: digest(data) }
        console.log(name)
      }
    }
    await capture('hybrid', keys)
    if (id === swiss || id === norway) {
      for (const mode of ['instanced', 'trace']) {
        assert.ok((await load(alpineCase(world, mode), true)).shared)
        await capture(mode, id === swiss ? [0, 'cushion', 'underleaf', 'pass'] : [0, 'reach', 'pass'])
      }
    }
    assert.deepEqual(errors, [])
    await writeFile(
      join(out, 'stills.json'),
      JSON.stringify({ system, device, settings, shots }, null, 2) + '\n',
    )
  }
})
