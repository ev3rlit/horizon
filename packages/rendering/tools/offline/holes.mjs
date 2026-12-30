import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { nativeExecutor } from '@everlight/rendering/offline/node'
import { pathTrace } from '@everlight/rendering/offline'
import { gratings, grating } from './grate.mjs'
import { digest } from './metrics.mjs'
const [dir, dest] = process.argv.slice(2)
const data = []
const engine = nativeExecutor()
for (const [index, name] of Object.keys(gratings).entries()) {
  const f = grating(name)
  const [w, h] = f.size
  const view = engine.prepare(f, pathTrace(1))
  const c = await view.center()
  view.release()
  for (const api of ['cpu', 'webgpu', 'webgl2']) {
    const stem = join(dir, api + '.structure.grate.' + (index + 1))
    const report = api === 'cpu' ? { frame: f } : JSON.parse(readFileSync(stem + '.json', 'utf8'))
    assert(!report.failure)
    assert.deepEqual(report.frame, f)
    const bytes = api === 'cpu' ? null : readFileSync(stem + '.hit')
    if (bytes) assert.equal(digest(bytes), report.buffers.hit.sha256)
    const mask = bytes ? new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4) : null
    if (mask) assert.equal(mask.length, w * h * 4)
    let holes = 0,
      wrong = 0,
      first
    const [nu, nv, limit] = gratings[name]
    for (let k = 0; k < w * h; k++) {
      const i = k % w,
        j = Math.floor(k / w)
      const offset = name === 'deck' ? 0.5 : 0
      const u = ((i + offset) * nu) / w,
        v = ((j + offset) * nv) / h
      const hidden = Math.abs((u % 1) - 0.5) < limit && Math.abs((v % 1) - 0.5) < limit
      const id = mask ? mask[k * 4] - 1 : c.instance[k]
      if (hidden) holes++
      if (id !== (hidden ? -1 : 0)) {
        wrong++
        first ??= { i, j, hidden, id }
      }
    }
    assert.equal(holes, nu * nv)
    console.log(name, api, w * h, holes, wrong, first ?? '')
    data.push({
      name,
      api,
      checked: w * h,
      holes,
      wrong,
      first,
      report,
      sha256: digest(bytes ?? c.instance),
    })
  }
}
engine.close()
writeFileSync(dest, JSON.stringify(data, null, 2) + '\n')
assert(data.every((r) => r.wrong === 0))
