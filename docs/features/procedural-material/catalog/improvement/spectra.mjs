// Offline import of public tabulated optical constants. The source bytes do not enter the engine.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
const sources = JSON.parse(readFileSync(new URL('optical-sources.json', import.meta.url), 'utf8'))
const dir = process.argv[2]
const digit = (x) => Number(x.toPrecision(10))
function interpolate(values, nm, k) {
  const i = values.findIndex((x) => x[0] >= nm)
  if (i < 0 || nm < values[0][0]) throw Error('outside measurement interval')
  if (values[i][0] === nm) return values[i][k]
  const a = values[i - 1],
    b = values[i]
  return a[k] + ((b[k] - a[k]) * (nm - a[0])) / (b[0] - a[0])
}
const tables = {}
for (const { key, blob, sha256 } of sources) {
  const raw = readFileSync(join(dir, key + '.yml'))
  assert.equal(
    createHash('sha1')
      .update('blob ' + raw.length + '\0')
      .update(raw)
      .digest('hex'),
    blob,
  )
  assert.equal(createHash('sha256').update(raw).digest('hex'), sha256)
  const text = raw.toString()
  assert.ok(text.includes('CC0 1.0'))
  const measured = text
    .split('\n')
    .filter((s) => /^\s+\d+\.\d+\s+/.test(s))
    .map((s) => {
      const [um, ...other] = s.trim().split(/\s+/).map(Number)
      return [digit(um * 1000), ...other]
    })
  const formula = Number(text.match(/type: formula (\d)/)?.[1])
  const factors = text
    .match(/coefficients: (.+)/)?.[1]
    .split(/\s+/)
    .map(Number)
  const knots = measured.map((x) => x[0]).filter((x) => x > 400 && x < 700)
  const wavelengths = [
    ...new Set([
      400,
      ...knots,
      700,
      ...(formula ? Array.from({ length: 61 }, (_, i) => 400 + 5 * i) : []),
    ]),
  ].sort((a, b) => a - b)
  const points = wavelengths.map((nm) => {
    let n, k
    if (formula) {
      // Published Sellmeier formula 1 lists wavelengths, formula 2 gives squared values.
      assert.ok(formula === 1 || formula === 2)
      const w2 = (nm * 0.001) ** 2
      let n2 = 1 + factors[0]
      for (let i = 1; i < factors.length; i += 2)
        n2 += (factors[i] * w2) / (w2 - factors[i + 1] ** (formula === 1 ? 2 : 1))
      n = Math.sqrt(n2)
      k = measured.length ? interpolate(measured, nm, 1) : 0
    } else {
      n = interpolate(measured, nm, 1)
      k = interpolate(measured, nm, 2)
    }
    assert.ok(n > 0 && k >= 0)
    return [nm, digit(n), digit(k)]
  })
  tables[key] = {
    kind: ['Water', 'Crown', 'Diamond'].includes(key) ? 'dielectric' : 'conductor',
    points,
  }
}
console.log('// Generated with improvement/spectra.mjs. Optical data from refractiveindex.info (CC0).')
console.log('// See improvement/optical-sources.json for exact blob IDs and upstream publications.')
console.log('// prettier-ignore')
console.log('export const optics = {')
for (const [id, x] of Object.entries(tables)) console.log('  ' + id + ': ' + JSON.stringify(x) + ',')
console.log('} as const')
