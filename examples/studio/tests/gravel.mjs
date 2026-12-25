import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { onLandscape } from './landscape-host.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'

const gl = process.argv.includes('--gl')
const out = 'artifacts/close/' + (gl ? 'webgl' : 'webgpu')
await mkdir(out, { recursive: true })
const world = JSON.parse(await readFile('examples/studio/worlds/08-romsdalen.json', 'utf8'))
world.terrain.cover = 0
world.terrain.elevation.alpine.turfDepth = 0
delete world.meadows
for (const key of [
  'grassBlades',
  'grassClumps',
  'grassFringe',
  'grassStands',
  'grassSubstrate',
  'grassCanopy',
  'turfRelief',
  'turfFibres',
  'turfTrace',
  'turfShoots',
  'turfShadows',
])
  world.render.passes[key] = false
await onLandscape({ width: 1440, height: 810, gl }, async ({ load, page, errors }) => {
  const reference = new Map()
  const snapshot = async (pose) => page.evaluate((pose) => go.snapshot({ frame: 198, pose }), pose)
  for (const mode of ['base', 'relief']) {
    if (mode === 'relief' && process.argv.includes('--base')) break
    if (mode === 'base') delete world.render.passes.gravelRelief
    else world.render.passes.gravelRelief = true
    assert.equal((await load(world)).plants, 0)
    const views = []
    for (const [x, z] of [
      [3340.98, 2191.62],
      [3341.72, 2192.84],
      [3340.27, 2191.68],
    ]) {
      const { clearance } = await snapshot({ eye: [x, 2, z], target: [x, 0, z - 0.1], fov: 46 })
      const y = 2 - clearance
      const index = views.length
      const pose = {
        id: ['macro', 'bankLow', 'silt'][index],
        label: ['자갈 30cm', '강둑 낮은 시선', '퇴적층 30cm'][index],
        frame: 198,
        eye: index === 1 ? [x, y + 0.3, z] : [x, y + 0.24, z + 0.18],
        target: index === 1 ? [x + 0.2, y + 0.04, z - 0.78] : [x, y, z],
        fov: index === 1 ? 54 : 47,
      }
      if (index !== 1)
        assert.ok(Math.abs(Math.hypot(...pose.eye.map((v, i) => v - pose.target[i])) - 0.3) < 1e-8)
      views.push(pose)
    }
    await writeFile(
      out + '/' + mode + '.json',
      JSON.stringify({ ...world, bookmarks: [...world.bookmarks, ...views] }, null, 2) + '\n',
    )
    for (const pose of views) {
      const { image, clearance, stats } = await snapshot(pose)
      const png = Buffer.from(image, 'base64')
      assert.ok(clearance > 0)
      await writeFile(out + '/' + mode + '-' + pose.id + '.png', png)
      console.log(mode, pose.id, pose.eye, clearance, stats.calls, stats.triangles)
      if (mode === 'base') reference.set(pose.id, png)
      else {
        const change = measureRGB(reference.get(pose.id), png)
        console.log('RGB delta', change.mean)
        assert.ok(change.mean > 1)
      }
    }
    if (mode === 'relief')
      console.log(
        'return',
        compare(
          await readFile(out + '/relief-macro.png'),
          Buffer.from((await snapshot(views[0])).image, 'base64'),
        ),
      )
    assert.deepEqual(errors, [])
  }
})
