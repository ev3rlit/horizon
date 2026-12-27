// Offline observations in DISPLAY code values. These are neither linear radiance nor a paint mask.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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

type Drive = { name: string; motion: number; full: boolean; sha256: string; level: number }
type PixelDelta = Pick<ReturnType<typeof comparePixels>, 'mean' | 'p99' | 'max' | 'x' | 'y'>

// Summarise every pair, including the first missed frame and both sides of every switch.
// Once automatic detail has changed, the two histories may still differ after restoration.
export function inspectDrive(frames: Drive[], delta: (a: Drive, b: Drive) => PixelDelta, count = 600) {
  assert.equal(frames.length, 2 * count)
  const transitions: number[] = []
  let level = 0
  const rows = frames.slice(0, count).map((a, i) => {
    const b = frames[count + i]
    assert.equal(a.name, 'F-detail-' + i)
    assert.equal(b.name, 'F-auto-' + i)
    assert.ok(a.full && !b.full && a.motion === i && b.motion === i)
    assert.ok(a.level === 0 && (b.level === 0 || b.level === 1))
    if (b.level !== level) transitions.push(i)
    level = b.level
    const { mean, p99, max, x, y } = delta(a, b)
    return { index: i, level, mean, p99, max, x, y }
  })
  assert.ok(transitions.length >= 2 && transitions[0] > 0 && level === 0, 'No round trip')
  const identical = rows.filter((r) => r.max === 0).length
  return {
    pairs: count,
    identical,
    transitions,
    firstDifference: rows.find((r) => r.max > 0) ?? null,
    beforeSwitch: rows.filter((r) => r.index < transitions[0] && r.max > 0).length,
    worstMean: rows.reduce((a, b) => (b.mean > a.mean ? b : a)),
    worstPixel: rows.reduce((a, b) => (b.max > a.max ? b : a)),
    observations: rows.filter(
      (r) =>
        r.index === 0 || r.index === count - 1 || transitions.some((i) => Math.abs(i - r.index) <= 1),
    ),
  }
}

export function driveDifferences(folder: string) {
  const { frames, stage, variant, api, build } = JSON.parse(
    readFileSync(join(folder, 'report.json'), 'utf8'),
  )
  assert.equal(stage, 'complete')
  assert.equal(variant, 'M1R1')
  const read = (frame: Drive) => {
    const file = readFileSync(join(folder, frame.name + '.png'))
    assert.equal(createHash('sha256').update(file).digest('hex'), frame.sha256, frame.name)
    assert.equal(file.readUInt32BE(16), 1920)
    assert.equal(file.readUInt32BE(20), 1080)
    return file
  }
  const drive = inspectDrive(
    frames.filter((f: Drive) => f.motion !== undefined),
    (a, b) => {
      const left = read(a),
        right = read(b)
      if (left.equals(right)) return { mean: 0, p99: 0, max: 0, x: 0, y: 0 }
      return comparePixels(PNG.sync.read(left).data, PNG.sync.read(right).data, 1920)
    },
  )
  return { api, build, ...drive }
}

if (import.meta.main)
  console.log(
    JSON.stringify(
      process.argv[2] === '--drive'
        ? driveDifferences(process.argv[3])
        : differences(process.argv[2], process.argv[3]),
      null,
      2,
    ),
  )
