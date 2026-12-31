import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { names, digest, load64, read } from './metrics.mjs'
import assert from 'node:assert/strict'
const [raw, oracle, dest, id = '2', cpu = '0', mode = 'observe', suffix = 'center'] =
  process.argv.slice(2)
const accepted = JSON.parse(readFileSync(join(oracle, 'sealed.json')))
const criteria = read('criteria').geometry
const results = []
for (const name of names) {
  const { frame } = JSON.parse(readFileSync(join(oracle, name + '.input.json')))
  const [w, h] = frame.size
  const center = load64(join(raw, 'oracle', name + '.' + suffix))
  assert.equal(
    digest(center),
    suffix === 'center'
      ? accepted.results[name].center
      : JSON.parse(readFileSync(join(oracle, 'center-order.json')))[name],
  )
  const n = w * h,
    border = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const x = i % w,
      y = Math.floor(i / w)
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) continue
        if (center[2 * i] !== center[2 * (i + dx + dy * w)]) border[i] = 1
      }
  }
  for (const api of ['cpu', 'webgpu', 'webgl2']) {
    const path = join(
      raw,
      'gpu',
      [api, name, api === 'cpu' ? 'observe' : mode, api === 'cpu' ? cpu : id].join('.'),
    )
    if (!existsSync(path + '.json') || !existsSync(path + '.hit')) continue
    const record = JSON.parse(readFileSync(path + '.json'))
    const b = readFileSync(path + '.hit')
    assert.equal(digest(b), record.buffers.hit.sha256)
    const hit =
      api === 'cpu'
        ? new Float64Array(b.buffer, b.byteOffset, b.byteLength / 8)
        : new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)
    const stride = api === 'cpu' ? 2 : 4
    assert.equal(hit.length, n * stride)
    const row = {
      api,
      name,
      source: record.frame.sourceKey === frame.sourceKey,
      observation: record.frame.viewKey === frame.viewKey,
      pixels: n,
      excluded: 0,
      interior: 0,
      misses: 0,
      idMismatch: 0,
      missMismatch: 0,
      depthMismatch: 0,
      nonfinite: 0,
      maxAbsM: 0,
      maxRatio: 0,
      atBoundary: { mismatch: 0 },
      examples: [],
      evidence: record,
    }
    for (let i = 0; i < n; i++) {
      const j = i * stride
      const actual = hit[j] - (api === 'cpu' ? 0 : 1),
        expected = center[2 * i],
        z = center[2 * i + 1],
        value = hit[j + 1]
      if (border[i]) {
        row.excluded++
        if (actual !== expected) row.atBoundary.mismatch++
        continue
      }
      row.interior++
      if (!Number.isFinite(value) || !Number.isSafeInteger(actual)) row.nonfinite++
      if (expected === -1) row.misses++
      const delta = Math.abs(z - value),
        tolerance = Math.max(criteria.depthAbsM, criteria.depthRelative * z)
      if (actual !== expected) {
        row.idMismatch++
        if ((actual === -1) !== (expected === -1)) row.missMismatch++
      } else {
        row.maxAbsM = Math.max(row.maxAbsM, delta)
        row.maxRatio = Math.max(row.maxRatio, delta / tolerance)
        if (delta > tolerance) row.depthMismatch++
      }
      if ((actual !== expected || delta > tolerance) && row.examples.length < 12)
        row.examples.push({ x: i % w, y: Math.floor(i / w), expected, actual, z, value })
    }
    row.pass =
      row.source &&
      row.observation &&
      row.interior > 0 &&
      row.nonfinite + row.idMismatch + row.depthMismatch === 0
    console.log(
      name,
      api,
      row.source,
      row.observation,
      row.interior,
      row.idMismatch,
      row.depthMismatch,
      row.maxRatio.toFixed(1),
      JSON.stringify(row.examples[0] ?? ''),
    )
    results.push(row)
  }
}
writeFileSync(dest, JSON.stringify({ criteria, results }, null, 2) + '\n')
if (results.length !== 12 || !results.every((row) => row.pass)) process.exitCode = 1
