import { writeFile, mkdir, rename } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { coatBytes, writeCoat } from './coat-atlas'
import { PNG } from 'pngjs'
import { createMaterialGraph } from '@everlight/rendering/material'
import { functions, functionPalette } from '../../../../libraries/materials/recipes'
import { surfaces, resolution, packTile, type SurfaceId, coatSize, coatIds, coats } from './surfaces'
const requested = process.argv.slice(2)
for (const id of requested) {
  if (id !== 'coats' && !Object.hasOwn(surfaces, id))
    throw new Error(
      'Unknown surface ' + id + '. Choose ' + [...Object.keys(surfaces), 'coats'].join(', '),
    )
}
const folder = new URL('maps/', import.meta.url)
await mkdir(folder, { recursive: true })
for (const id of Object.keys(surfaces) as SurfaceId[]) {
  if (requested.length && !requested.includes(id)) continue
  const { source, extent } = surfaces[id]
  const graph = createMaterialGraph({ source, functions, palette: functionPalette })
  const { valid, issues } = graph.read()
  if (!valid) throw Error(JSON.stringify([id, issues]))
  const size = resolution[id]
  for (const rain of [0, 1]) {
    const start = performance.now()
    const result = graph.inspect('wet', 'value', {
      width: size,
      height: size,
      extentM: [extent, extent],
      inputs: { 'weather.rain': rain },
    })
    if (!result.ok) throw Error(JSON.stringify(result.error))
    const packed = packTile(result.value)
    const save = async (channel: string, data: Uint8Array) => {
      const img = new PNG({ width: size, height: size })
      img.data = Buffer.from(data)
      const file = new URL(id + '-' + channel + '.png', folder)
      const tmp = new URL(file.href + '.' + process.pid + '.tmp')
      await writeFile(tmp, PNG.sync.write(img))
      await rename(tmp, file)
    }
    await save(rain ? 'wet' : 'color', packed.color)
    if (!rain) await save('physical', packed.physical)
    console.log(id, rain, size, Math.round(performance.now() - start) + 'ms')
  }
}

if (!requested.length || requested.includes('coats')) {
  const atlas = new Uint8Array(coatBytes)
  for (const id of coatIds) {
    const { source, extent } = coats[id]
    const graph = createMaterialGraph({ source, functions, palette: functionPalette })
    if (!graph.read().valid) throw Error(JSON.stringify([id, graph.read().issues]))
    function tile(rain: number) {
      const result = graph.inspect('wet', 'value', {
        width: coatSize,
        height: coatSize,
        extentM: [extent, extent],
        inputs: { 'weather.rain': rain },
      })
      if (!result.ok) throw Error(JSON.stringify(result.error))
      return packTile(result.value)
    }
    writeCoat(atlas, id, { width: coatSize, ...tile(0), wet: tile(1).color })
    console.log(id, coatSize)
  }
  const file = new URL('coats.rgba.gz', folder)
  const tmp = new URL(file.href + '.' + process.pid + '.tmp')
  await writeFile(tmp, gzipSync(atlas))
  await rename(tmp, file)
}
