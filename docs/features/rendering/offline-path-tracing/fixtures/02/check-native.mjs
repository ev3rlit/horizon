// Geometry and sampling contract only. No engine, GPU or rendered pixels.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const { schema, source, minimum, views } = JSON.parse(read('native.json'))
assert.equal(schema, 'tracing.native.1')
assert.equal(source, 'shots.json')
assert.deepEqual(minimum, { short: 1080, long: 1920 })
const previous = JSON.parse(read(source))
assert.equal(previous.clip.count, 288)
assert.equal(views.length, 3)
assert.equal(previous.views.length, views.length)
const contract = read('../../contract.ko.md')
const proposal = read('../../../offline-path-tracing.ko.md')
const sizes = [
  [1280, 1920],
  [2582, 1080],
  [1400, 1960],
]
let regions = 0
for (const [i, view] of views.entries()) {
  const original = previous.views[i]
  const [w, h] = view.size
  const [ow, oh] = original.size
  assert.equal(view.scene, original.scene)
  assert.equal(view.detail, original.detail)
  assert.deepEqual(view.size, sizes[i])
  assert.ok(view.size.every((n) => Number.isSafeInteger(n) && n % 2 === 0))
  assert.ok(Math.min(w, h) >= minimum.short && Math.max(w, h) >= minimum.long)
  assert.ok(Math.abs(w * oh - h * ow) * 2 <= oh)
  assert.deepEqual(Object.keys(view.roi).sort(), Object.keys(original.roi).sort())
  for (const [id, rect] of Object.entries(view.roi)) {
    const [x, y, dx, dy] = original.roi[id]
    // Minimal half-open integer cover of the original normalized bounds.
    const [l, t, width, height] = rect
    const r = l + width,
      b = t + height
    assert.ok(rect.every(Number.isSafeInteger) && l >= 0 && t >= 0 && r <= w && b <= h)
    assert.ok(width > 0 && height > 0)
    assert.ok(l * ow <= x * w && x * w < (l + 1) * ow)
    assert.ok(t * oh <= y * h && y * h < (t + 1) * oh)
    assert.ok((r - 1) * ow < (x + dx) * w && (x + dx) * w <= r * ow)
    assert.ok((b - 1) * oh < (y + dy) * h && (y + dy) * h <= b * oh)
    assert.ok(contract.includes(JSON.stringify(rect)), id)
    regions++
  }
  assert.ok(proposal.includes('nativeSize(' + w + ', ' + h + ')'))
  assert.ok(proposal.includes((w * h).toLocaleString('en-US')))
  if (!view.detail) {
    const paths = BigInt(w) * BigInt(h) * BigInt(previous.clip.count) * 256n
    assert.ok(contract.includes(paths.toLocaleString('en-US')))
    console.log(view.scene, w + 'x' + h, String(paths), 'expected camera paths')
  }
}
assert.equal(regions, 9)
console.log('3 native views and 9 regions OK. No rendering performed.')
