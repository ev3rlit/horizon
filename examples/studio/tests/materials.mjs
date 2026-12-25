import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { onLandscape } from './landscape-host.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'

const gl = process.argv.includes('--gl')
const dir = 'artifacts/materials/' + (gl ? 'webgl' : 'webgpu')
await mkdir(dir, { recursive: true })
const world = JSON.parse(await readFile('examples/studio/worlds/08-romsdalen.json', 'utf8'))
delete world.meadows
world.terrain.cover = 0
world.terrain.elevation.alpine.turfDepth = 0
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
const views = [
  {
    id: 'shoal',
    label: '물가의 자갈',
    frame: 198,
    eye: [3345.2209, 1.11, 2186.9151],
    target: [3341.5841, 0.15, 2181.0447],
    fov: 48,
  },
  {
    id: 'soil',
    label: '퇴적층 근접',
    frame: 198,
    eye: [3342, 1.84, 2194],
    target: [3340, 0.1, 2191],
    fov: 48,
  },
  {
    id: 'grains',
    label: '낮은 강둑',
    frame: 198,
    eye: [3340.82, 1.47, 2192.28],
    target: [3340.75, 0.32, 2190.29],
    fov: 52,
  },
]
world.bookmarks.push(...views)
const original = new Map()
await onLandscape({ width: 1440, height: 600, gl }, async ({ load, page, errors }) => {
  const capture = async (name) => {
    const { image, clearance } = await page.evaluate((k) => go.snapshot(k), name)
    assert.ok(clearance > 0, name + ' camera below ground')
    assert.deepEqual(errors, [])
    return Buffer.from(image, 'base64')
  }
  for (const mode of ['original', 'layered']) {
    world.render.passes.layeredMaterials = mode === 'layered'
    await writeFile(dir + '/' + mode + '.json', JSON.stringify(world, null, 2) + '\n')
    assert.equal((await load(world)).plants, 0)
    for (const name of ['stones', ...views.map((v) => v.id)]) {
      const image = await capture(name)
      await writeFile(dir + '/' + mode + '-' + name + '.png', image)
      if (mode === 'original') original.set(name, image)
      else {
        const change = measureRGB(original.get(name), image)
        console.log(name, 'mean RGB change', change.mean)
        assert.ok(change.mean > 0.15, 'material toggle had no visible effect')
        if (name === 'soil') console.log('repeat', compare(image, await capture(name)))
      }
    }
  }
})
