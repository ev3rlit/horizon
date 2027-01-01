import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { materialSpatialTile } from '@everlight/rendering/material'
import { observeStructure, checkStructure } from '../../../scripts/composable-learning/structure.mjs'
import { assemble } from '../../../scripts/composable-learning/material.mjs'
import { referenceFixture } from '../reference.mjs'
import { observe, distance } from '../dev04/observe.mjs'
import { document, hash } from '../dev04/surface.mjs'

// Sealed diagnostic. Compare signed edge vectors half a span apart in the perpendicular direction.
// Deliberately independent of the projected means, peak detector and direction tensor.
export function span(samples) {
  const { heightM: v, width: w, height: h } = samples
  return [0, 1].map((d) => {
    const n = d ? h : w,
      m = d ? w : h,
      jump = Math.floor(m / 2)
    const at = (x, y) => v[d ? x * w + y : y * w + x]
    let ab = 0,
      aa = 0,
      bb = 0
    for (let x = 0; x < n - 1; x++)
      for (let y = 0; y < m - jump; y++) {
        const a = at(x + 1, y) - at(x, y),
          b = at(x + 1, y + jump) - at(x, y + jump)
        ab += a * b
        aa += a * a
        bb += b * b
      }
    return aa && bb ? ab / Math.sqrt(aa * bb) : null
  })
}
export async function measure(surface) {
  const stats = await observe(surface, ['step', 'size', 'axis', 'pitch', 'area'])
  const appearance = { ...stats.summary, rangeM: stats.signals.step[0] }
  delete appearance.firstPeakM
  return {
    structure: await observeStructure(surface),
    appearance,
    signals: stats.signals,
    span: span(surface.samples),
  }
}
export function compare(reference, candidate, row) {
  const errors = Object.fromEntries(
    [...new Set([row.primary, row.independent, 'axis', 'step'])].map((k) => [
      k,
      distance(k, reference.signals[k], candidate.signals[k])?.error ?? null,
    ]),
  )
  const spanError = candidate.span.map((v, i) =>
    v === null || reference.span[i] === null ? null : Math.abs(v - reference.span[i]),
  )
  return { structure: checkStructure(reference.structure, candidate.structure), errors, spanError }
}
export function source(row, p) {
  const { set, commit, bytes } = referenceFixture(row.id)
  assert.equal(commit, row.revision)
  assert.deepEqual([set.width, set.height], [p.size, p.size])
  return {
    surface: {
      samples: set,
      commit,
      datum: p.datum,
      normalY: p.normalY,
      colorEncoding: p.colors,
      boundary: p.boundary,
    },
    extentM: set.extentM,
    bytes,
  }
}
export function declaration(edit, seed, extentM) {
  if (!edit.shape) return document({}, seed, extentM)
  return { bundle: assemble(edit.shape, edit.coat, seed), render: { width: 128, height: 128, extentM } }
}
export function decoded(path, doc, expected) {
  const b = readFileSync(path)
  assert.equal(hash(b), expected)
  assert.equal(b.length, 1048576)
  const planes = Array.from(
    { length: 4 },
    (_, i) => new Float32Array(b.buffer, b.byteOffset + i * 262144, 65536),
  )
  return materialSpatialTile(
    { ...doc.render, x: 0, y: 0, planes },
    doc.render.extentM,
    doc.bundle.digest,
    'valid',
  )
}
