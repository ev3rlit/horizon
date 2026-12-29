import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const p95 = (values) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]
const num = (x) => Number(x.toFixed(8))
export function changes({ anchors, frames, scale }, side = 0) {
  const native = [],
    reference = [],
    absolute = []
  assert.ok(Number.isSafeInteger(scale) && scale > 0)
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i],
      last = frames[i - 1]
    assert.equal(i, frame.j)
    for (const k of ['native', 'reference']) assert.equal(frame[k].length, anchors.length)
    for (let j = 0; j < anchors.length; j++) {
      const a = frame.native[j],
        b = frame.reference[j]
      assert.equal(a === null, b === null)
      if (a === null) continue
      assert.ok(Number.isSafeInteger(a) && Number.isSafeInteger(b))
      if (side && side !== Math.sign(anchors[j][0])) continue
      absolute.push(Math.abs(a - b) / scale)
      if (!last || last.native[j] === null) continue
      native.push(Math.abs(a - last.native[j]) / scale)
      reference.push(Math.abs(b - last.reference[j]) / scale)
    }
  }
  assert.ok(native.length > 0)
  const excess = p95(native) - p95(reference)
  return {
    pairs: native.length,
    native: num(p95(native)),
    reference: num(p95(reference)),
    excess: num(excess),
    absoluteP95: num(p95(absolute)),
    status: excess <= 0.02 ? 'pass' : 'fail',
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const marker = 'const extras = atlas ? [atlas.feature] : []'
  const script = createHash('sha256')
    .update(
      read('stage.mjs').replace(marker, marker + '; extras.push(probeFeature)') +
        '\n' +
        read('motion-client.mjs'),
    )
    .digest('hex')
  const reports = [],
    checks = new Map()
  for (const variant of ['before', 'after'])
    for (const backend of ['webgpu', 'webgl2'])
      for (const work of ['legacy', 'oak', 'wear']) {
        const r = JSON.parse(read('motion/' + variant + '/' + work + '-' + backend + '.json'))
        assert.deepEqual(
          [
            r.variant,
            r.backend,
            r.work,
            r.script,
            r.frames.length,
            r.anchors.length,
            r.grid,
            r.viewport,
            r.readback,
          ],
          [variant, backend, work, script, 240, 60, [4, 4], [1920, 1080], [480, 270]],
        )
        const identity = {
          chrome: r.chrome,
          anchors: r.anchors,
          active: r.frames.map((f) => f.native.map(Number.isFinite)),
        }
        const key = backend + '/' + work
        if (checks.has(key)) assert.deepEqual(identity, checks.get(key))
        else checks.set(key, identity)
        const row = {
          variant,
          backend,
          work,
          all: changes(r),
          left: changes(r, -1),
          right: changes(r, 1),
        }
        reports.push(row)
        console.log(
          variant,
          key,
          row.all.pairs,
          row.all.native,
          row.all.reference,
          row.all.excess,
          row.all.status,
          row.left.status,
          row.right.status,
        )
      }
  writeFileSync(
    new URL('motion.json', import.meta.url),
    JSON.stringify(
      {
        script,
        scope:
          'Two coplanar panels. Central 480x270 crop. Matched exposed linear luminance before display mapping. P95 over adjacent visible pairs.',
        limit: 0.02,
        reports,
      },
      null,
      2,
    ) + '\n',
  )
}
