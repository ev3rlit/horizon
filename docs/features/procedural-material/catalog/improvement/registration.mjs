// Read the source grid, not the provider's marketing size. Check the decoded row
// stride separately when reading each channel to rule out swapped axes.
import { openSync, closeSync, readSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { lines } from './reference.mjs'

export function dimensions(path) {
  const fd = openSync(path, 'r')
  try {
    const bytes = Buffer.alloc(10)
    const chunk = (start, size) => {
      assert.equal(readSync(fd, bytes, 0, size, start), size, path)
      return bytes
    }
    if (path.endsWith('.png')) {
      chunk(16, 8)
      return [bytes.readUInt32BE(), bytes.readUInt32BE(4)]
    }
    assert.equal(chunk(0, 2).readUInt16BE(), 0xffd8, path)
    for (let at = 2, i = 0; i < 1024; i++) {
      chunk(at, 9)
      assert.equal(bytes[0], 255, path)
      if (bytes[1] === 255) {
        at++
        continue
      }
      const marker = bytes[1],
        size = bytes.readUInt16BE(2)
      assert.ok(size >= 2 && marker !== 0xda, path)
      if ([0xc0, 0xc1, 0xc2, 0xc3].includes(marker))
        return [bytes.readUInt16BE(7), bytes.readUInt16BE(5)]
      at += size + 2
    }
    throw Error('No frame ' + path)
  } finally {
    closeSync(fd)
  }
}
export function grids(root, row) {
  const inputs = [row.colorKey + '.jpg', 'Rough.jpg', 'normal.png']
  if (row.pins.Metal) inputs.push('Metal.jpg')
  if (row.pins.AO) inputs.push('AO.jpg')
  if (row.physical) inputs.push('height.png')
  if (row.binding.mask) inputs.push('mask.png')
  return Object.fromEntries(
    inputs.map((name) => [name, dimensions(join(root, 'reference', row.id, name))]),
  )
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const changes = []
  for (const s of lines('source.jsonl')) {
    const sizes = grids(process.argv[2], s)
    const [w, h] = sizes['normal.png']
    for (const [channel, [x, y]] of Object.entries(sizes))
      if (x !== w || y !== h)
        changes.push({ id: s.id, channel, source: [x, y], target: [w, h], dx: x - w, dy: y - h })
  }
  const types = [...Map.groupBy(changes, (c) => [c.dx, c.dy].join(','))].map(([axis, r]) => [
    axis,
    r.length,
    r[0],
  ])
  console.log(
    JSON.stringify({ changed: changes.length, files: new Set(changes.map((r) => r.id)).size, types }),
  )
}
