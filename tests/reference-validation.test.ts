import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  averageImage,
  comparePatch,
  integrateFloor,
  interval,
  region,
  rmse,
} from '../scripts/reference/metrics'
import { record, sha256 } from '../scripts/reference/record'
import { decodePfm } from '../packages/reference/src/film'
import { empty } from '../packages/reference/src/fixtures'

test('Only independent seeds count toward the two-sided confidence and relative error limits', () => {
  const flat = Array<number>(8).fill(1)
  assert.ok(comparePatch(flat, flat).pass)
  assert.ok(
    !comparePatch(
      flat.map((x) => x + 0.06),
      flat,
    ).pass,
  )
  const noisy = flat.map((x, i) => x + (i % 2 ? 0.1 : -0.1))
  assert.ok(!comparePatch(noisy, flat).pass)
  assert.ok(!comparePatch(flat, noisy).pass)
  assert.throws(() => interval(flat.slice(1)), /eight/)
  assert.throws(() => interval([NaN, ...flat.slice(1)]), /finite/)
  const series = interval([1, 2, 3, 4, 5, 6, 7, 8])
  assert.ok(Math.abs(series.half95 - 2.3646242516 * Math.sqrt(6 / 8)) < 1e-10)
})

test('Error metrics use all linear RGB components and patch coordinates are top-left', () => {
  const a = { width: 2, height: 2, rgb: new Float64Array(12) }
  const b = { ...a, rgb: a.rgb.slice() }
  b.rgb.set([1, 2, 4], 3)
  assert.equal(rmse(a, b), Math.sqrt(21 / 12))
  const avg = averageImage([a, b])
  assert.equal(region(avg, [1, 0, 1, 1]).mean, 0.2126 / 2 + 0.7152 + 0.0722 * 2)
  assert.equal(region(avg, [0, 1, 1, 1]).mean, 0)
  assert.throws(() => region(avg, [0, 1, 2, 2]), /outside/)
  assert.throws(() => rmse(avg, { ...a, width: 9 }), /Mismatched/)
  assert.ok(Math.abs(integrateFloor(32) / integrateFloor(64) - 1) < 0.0001)
})

test('Empty-scene record is readable and every file matches its digest', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-reference-'))
  try {
    const report = await record(
      empty(),
      { width: 11, height: 9, seed: 0, mode: 'path' },
      [2, 4],
      -2,
      dir,
    )
    assert.equal(report.rays.camera, 396)
    assert.equal(report.rays.shadow, 0)
    assert.equal(report.rays.bounce, 0)
    assert.equal(report.nonFinite, 0)
    assert.equal(report.maxPassError, 0)
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'stats.json'), 'utf8')), report)
    for (const [file, digest] of Object.entries(report.files)) {
      assert.equal(sha256(readFileSync(join(dir, file))), digest)
    }
    const image = decodePfm(readFileSync(join(dir, 'radiance.pfm')))
    assert.ok(image.rgb.every((v, i) => v === [0.125, 0.5, 2][i % 3]))
    assert.equal(report.files['spp-2.pfm'], report.files['radiance.pfm'])
    assert.equal(report.files['radiance.pfm'], report.files['emission.pfm'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
