// Evaluate a switched source in the receiver's own capture row, then through the real camera.
// A front-side ray with zero signal cannot be a passing leak test.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { hash } from '../03/collect.mjs'
const load = (label, api, mode) => {
  const f = join(import.meta.dirname, 'room', label, api + '-' + mode + '.json')
  if (!existsSync(f)) return
  const bytes = readFileSync(f)
  return { ...JSON.parse(bytes), digest: hash(bytes) }
}
export function checkContact(base, result) {
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.size, [1920, 1080])
  assert.equal(base.mode, result.mode)
  assert.equal(base.api, result.api)
  const d = result.data,
    rows = d.journal
  assert.equal(rows.length, 5)
  assert.deepEqual(base.data.region, d.region)
  assert(d.stable && base.data.stable)
  const [lit, dark, , , repeat] = rows
  for (const [i, r] of rows.entries()) {
    assert.equal(r.cells[0].key, base.data.journal[i].cells[0].key)
    assert.deepEqual(r.cells[0].position, base.data.journal[i].cells[0].position)
    assert.equal(r.cells.length, 1)
    assert.equal(r.support, base.data.journal[i].support)
    assert.equal(r.direct, base.data.journal[i].direct)
  }
  const contrast = (k) => (lit[k] && dark[k] ? Math.abs(lit[k][0] - dark[k][0]) : null)
  const front = contrast('front'),
    back = contrast('back'),
    near = contrast('nearBack'),
    rough = contrast('rough'),
    smooth = contrast('reflected')
  const noise = Math.abs(repeat.front[0] - lit.front[0])
  assert.equal(front, d.exposed)
  assert.equal(back, d.leak)
  const ratio = front > noise ? back / front : null
  const gates = {
    camera: d.light > d.noise && d.ratio !== null && d.ratio <= 0.05,
    contact: ratio !== null && ratio <= 0.05,
    preserve: base.data.light > base.data.noise && d.light >= 0.99 * base.data.light,
    front: smooth === null || rough === null ? null : smooth > noise && rough > noise,
    near: near === null || ratio === null ? null : near / front <= 0.05,
  }
  return {
    api: result.api,
    mode: result.mode,
    hash: result.digest,
    reference: base.digest,
    front,
    back,
    near,
    ratio,
    smooth,
    rough,
    light: d.light,
    v0: base.data.light,
    noise: d.noise,
    wallRatio: d.ratio,
    depthError: lit.receiver?.[1] ?? null,
    gates,
    status: Object.values(gates).includes(false)
      ? 'fail'
      : Object.values(gates).includes(null)
        ? 'incomplete'
        : 'pass',
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = join(import.meta.dirname, 'reports')
  mkdirSync(out, { recursive: true })
  for (const label of process.argv.slice(2)) {
    const rows = []
    for (const api of ['webgpu', 'webgl2'])
      for (const m of ['moments', 'distance']) {
        const r = load(label, api, m)
        if (!r) continue
        try {
          rows.push(checkContact(load('V0', api, m), r))
        } catch (e) {
          rows.push({ api, mode: m, status: 'fail', error: String(e).slice(0, 450) })
        }
      }
    const summary = {
      label,
      rows,
      complete: rows.length === 4 && rows.every((x) => x.status === 'pass'),
    }
    console.log(
      label,
      rows.map((r) => r.status),
      rows.find((r) => r.error)?.error,
    )
    writeFileSync(join(out, label + '-contact.json'), JSON.stringify(summary, null, 2) + '\n')
  }
}
