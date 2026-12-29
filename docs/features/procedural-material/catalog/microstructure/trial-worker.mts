// Development screen only. Final results go through the full reference observer again.
import { read, hash } from '../improvement/reference.mjs'
import { join } from 'node:path'
import { writeFileSync, renameSync } from 'node:fs'
import { compareMaterial } from '@everlight/rendering/material'
import assert from 'node:assert/strict'
import { readNativeReference } from '../improvement/native-reference.mjs'
import { colorForComparison } from '../improvement/grid-color.mjs'
import { tileValues } from '../improvement/observations.mts'
import { fixed } from '../improvement/structure.mjs'
import { captures } from '../improvement/light.mjs'
import { bands } from './measures.mts'

async function main() {
  const { root, record, output, input, basis, previous } = read(process.argv[2])
  const { id, width, height, extentM, plates, ...metadata } = record
  const n = width * height
  const frames = Buffer.allocUnsafeSlow(n * 64 * plates.length)
  let cursor = 0
  for await (const chunk of process.stdin) {
    assert.ok(cursor + chunk.length <= frames.length)
    chunk.copy(frames, cursor)
    cursor += chunk.length
  }
  assert.equal(cursor, frames.length)
  const target = readNativeReference(root, input, basis)
  const { negativeZ } = target
  const missingMask = record.metric === 'opening' && !target.alpha
  const reference = {
    ...target.set,
    normal: negativeZ ? undefined : target.set.normal,
    captures: negativeZ || missingMask ? undefined : captures(target.set, 'plane', target.alpha),
  }
  assert.deepEqual([negativeZ, missingMask], [previous.source.negativeZ, previous.source.missingMask])
  // Measure cross-channel drift on the actual raw planes. A shader recompile
  // may change floating-point contraction even in an unrelated expression.
  // Keep every nonzero difference, including failed controls, for selection.
  const differences: any[] = []
  if (plates.length === 4 && plates[3].side === 'neutral') {
    const floats = new Float32Array(frames.buffer, frames.byteOffset, frames.byteLength / 4)
    const groups = [
      [0, 1, 'height'],
      [0, 2, 'color'],
      [1, 3, 'color'],
      [2, 3, 'height'],
    ] as const
    for (const [a, b, changes] of groups) {
      const count = Array(16).fill(0),
        maximum = Array(16).fill(0),
        total = Array(16).fill(0)
      for (let j = 0; j < 16; j++) {
        const start = Math.floor(j / 4) * 4 * n + (j % 4)
        for (let t = start; t < start + 4 * n; t += 4) {
          const delta = Math.abs(floats[a * n * 16 + t] - floats[b * n * 16 + t])
          if (delta === 0) continue
          assert.ok(Number.isFinite(delta))
          count[j]++
          total[j] += delta
          maximum[j] = Math.max(maximum[j], delta)
        }
      }
      const changing = (j: number) => (changes === 'color' ? j < 3 : (j >= 8 && j <= 11) || j === 15)
      differences.push({
        a,
        b,
        changes,
        drift: count.flatMap((pixels, j) =>
          pixels && !changing(j) ? [{ lane: j, pixels, peak: maximum[j], mean: total[j] / n }] : [],
        ),
      })
    }
  }
  const scored = new Map(),
    samples = []
  function compute(p: any, data: Buffer) {
    const planes = Array.from(
      { length: 4 },
      (_, i) => new Float32Array(data.buffer, data.byteOffset + i * n * 16, 4 * n),
    )
    const hashes = planes.map((x) => hash(x))
    const coverage = hash(Float32Array.from({ length: n }, (_, i) => planes[0][4 * i + 3]))
    colorForComparison(planes[0], p.backend)
    const { set, alpha } = tileValues({ x: 0, y: 0, width, height, planes }, extentM)
    const result = compareMaterial(reference, { ...set, captures: captures(set, 'plane', alpha) })
    assert.notEqual(result.status, 'invalid', JSON.stringify(result))
    const bin = new Uint32Array(90001)
    let count = 0
    for (let i = 0; i < n; i++)
      if (alpha[i] > 0) {
        const norm = set.normal!
        const t = Math.atan2(Math.hypot(norm[3 * i], norm[3 * i + 1]), norm[3 * i + 2])
        bin[Math.round((t * 180000) / Math.PI)]++
        count++
      }
    let rank = Math.ceil(count * 0.9),
      b = 0
    while (bin[b] < rank) rank -= bin[b++]
    return {
      planes: hashes,
      coverage,
      p90: b / 1000,
      status: result.status,
      emss: fixed(result.emss),
      reasons: result.reasons,
      scores: result.scores.map(fixed),
      diagnostics: Object.fromEntries(Object.entries(result.diagnostics).map(([k, v]) => [k, fixed(v)])),
      frequencies: bands(set, !negativeZ),
    }
  }
  for (const [i, { path, ...plate }] of plates.entries()) {
    const data = frames.subarray(i * n * 64, (i + 1) * n * 64)
    const raw = hash(data)
    if (!scored.has(raw)) {
      if (raw === previous.samples[1].raw) {
        const { p90, status, emss, reasons, scores, diagnostics } = previous.samples[1]
        const planes = Array.from({ length: 4 }, (_, j) =>
          hash(data.subarray(n * 16 * j, n * 16 * (j + 1))),
        )
        const rgba = new Float32Array(data.buffer, data.byteOffset, 4 * n)
        const coverage = hash(Float32Array.from({ length: n }, (_, j) => rgba[4 * j + 3]))
        scored.set(raw, {
          p90,
          status,
          emss,
          reasons,
          scores,
          diagnostics,
          planes,
          coverage,
          matchedBaseline: true,
        })
      } else scored.set(raw, compute(plate, data))
    }
    samples.push({ ...plate, raw, ...scored.get(raw) })
  }
  if (differences.length) console.log(id, 'leaks', JSON.stringify(differences.map((r) => r.drift)))
  const file = join(output, id + '.json')
  writeFileSync(
    file + '.part',
    JSON.stringify({ id, width, height, extentM, ...metadata, samples, differences }) + '\n',
  )
  renameSync(file + '.part', file)
  console.log(id, ...samples.map((v) => v.emss ?? v.status))
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
