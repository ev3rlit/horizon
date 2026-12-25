import { winterLight } from '../../../../examples/studio/polar-relay/lighting'
import { views } from '../../../../examples/studio/polar-relay/views'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { PNG } from 'pngjs'
import { type Archive } from '../../../../examples/studio/polar-relay/archive'
import { cornices, survey, topMap } from '../../../../examples/studio/polar-relay/cover'
import { layout } from '../../../../examples/studio/polar-relay/layout'
import { deck, laySnow, trails } from '../../../../examples/studio/polar-relay/snow'
import { polarRelay } from '../../../../examples/studio/polar-relay/reference/station'
import { sha256 } from '../../record'
import { out, snapshot } from '../render'

export const assets = 'examples/studio/assets/polar-relay/level'
export const input = (name: string) => readFileSync(join(assets, name))
export function production() {
  const station = polarRelay()
  const archive: Archive = JSON.parse(input('hardware.json').toString())
  const plan = layout(station, archive)
  const source = gunzipSync(input('hardware.bin.gz'))
  const altitude = topMap(station, plan, archive, source)
  const snow = laySnow()
  const prints = trails(snow)
  const caps = cornices(station, plan, altitude)
  return {
    station,
    archive,
    plan,
    source,
    altitude,
    snow,
    prints,
    caps,
    lit: winterLight(station.scene),
  }
}

export function prepare() {
  const level = production()
  const { station, plan, altitude, snow, prints, caps } = level
  mkdirSync(out, { recursive: true })
  const { station: json, scene } = snapshot(station)
  writeFileSync(join(out, 'station.json'), json)
  function map(name: string, width: number, height: number, data: Uint8Array) {
    const img = new PNG({ width, height })
    for (let i = 0; i < width * height; i++) {
      const dst = ((i % width) + (height - 1 - Math.floor(i / width)) * width) * 4
      img.data[dst] = data[2 * i]
      img.data[dst + 1] = data[2 * i + 1]
      img.data[dst + 2] = 0
      img.data[dst + 3] = 255
    }
    const bytes = PNG.sync.write(img, { colorType: 2 })
    writeFileSync(join(out, name + '.png'), bytes)
    return sha256(bytes)
  }
  const maps = {
    snow: map('snow-depth', deck.columns, deck.rows, snow),
    exposure: map('exposure', survey.size, survey.size, new Uint8Array(altitude.buffer)),
  }
  const hashes = Object.fromEntries(
    ['materials.json', 'hardware.json', 'hardware.bin.gz', 'fields.bin.gz', 'finishes.bin.gz'].map(
      (n) => [n, sha256(input(n))],
    ),
  )
  const record = {
    scene,
    views,
    environment: level.lit.data.environment,
    lights: level.lit.data.lights,
    station: sha256(json),
    hashes,
    deck,
    survey,
    maps,
    prints,
    ...plan,
    caps,
  }
  writeFileSync(join(out, 'level.json'), JSON.stringify(record) + '\n')
  console.log(
    'Fitted modules',
    plan.fixtures.length,
    'Replaced',
    plan.replaced.length,
    'Snow',
    caps.patches,
    'spans',
    caps.triangles.length,
    'triangles',
    prints.length,
    'steps',
  )
  return level
}
