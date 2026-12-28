import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { PNG } from 'pngjs'

/** Retain every violation of the v2 display maximum in the original paired observation. */
export function differencePoints(paired) {
  const bytes = (name) => readFileSync(join(paired, name))
  const ledger = bytes('ledger.ndjson')
    .toString()
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  const { cells } = JSON.parse(bytes('reservation.json'))
  const out = []
  for (const cell of cells.filter((c) => c.version === 'after' && c.api === 'webgpu' && c.id === 1)) {
    const { width, height } = cell
    const name = 'webgpu-D01-' + height + '-'
    const image = (version) => {
      const png = bytes(name + version + '.png')
      assert.equal(
        createHash('sha256').update(png).digest('hex'),
        ledger.find((r) => r.tag === name + version && r.status === 'done').png,
      )
      const decoded = PNG.sync.read(png)
      assert.deepEqual([decoded.width, decoded.height], [width, height])
      return decoded.data
    }
    const a = image('before'),
      b = image('after'),
      points = []
    for (let p = 0; p < width * height; p++) {
      const i = p * 4
      if (
        Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 2
      )
        points.push([p % width, Math.floor(p / width)])
    }
    if (points.length) for (const version of ['before', 'after']) out.push({ ...cell, version, points })
  }
  return out
}
