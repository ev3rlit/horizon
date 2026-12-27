// Offline observations in DISPLAY code values. These are neither linear radiance nor a paint mask.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { comparisons, retainComparison } from './shots'

export function comparePixels(a: Uint8Array, b: Uint8Array, width: number) {
  assert.equal(a.length, b.length)
  assert.ok(width > 0 && a.length > 0 && a.length % (width * 4) === 0)
  const bins = new Uint32Array(256)
  const pixels = a.length / 4
  let sum = 0,
    high = -1,
    worst = 0,
    clippedA = 0,
    clippedB = 0
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(
      Math.abs(a[i] - b[i]),
      Math.abs(a[i + 1] - b[i + 1]),
      Math.abs(a[i + 2] - b[i + 2]),
    )
    if (d > high) {
      high = d
      worst = i / 4
    }
    if (Math.max(a[i], a[i + 1], a[i + 2]) === 255) clippedA++
    if (Math.max(b[i], b[i + 1], b[i + 2]) === 255) clippedB++
    bins[d]++
    sum += d
  }
  const rank = (q: number) => {
    let n = 0
    for (let i = 0; i < 256; i++) if ((n += bins[i]) >= Math.ceil(q * pixels)) return i
    throw Error('Missing pixel')
  }
  return {
    width,
    height: pixels / width,
    pixels,
    clippedA,
    clippedB,
    mean: sum / pixels,
    p50: rank(0.5),
    p95: rank(0.95),
    p99: rank(0.99),
    max: high,
    x: worst % width,
    y: Math.floor(worst / width),
  }
}

export function differences(left: string, right: string) {
  const read = (folder: string, name: string) => PNG.sync.read(readFileSync(join(folder, name + '.png')))
  return comparisons()
    .filter(retainComparison)
    .map(({ name }) => {
      const a = read(left, name),
        b = read(right, name)
      assert.equal(a.width, b.width)
      assert.equal(a.height, b.height)
      return { name, ...comparePixels(a.data, b.data, a.width) }
    })
}
if (import.meta.main) console.log(JSON.stringify(differences(process.argv[2], process.argv[3]), null, 2))
