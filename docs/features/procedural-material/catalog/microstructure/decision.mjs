// Acceptance is always paired. Tested thresholds come from the frozen grade,
// including null entries. No optimisation can promote a missing measurement.
import assert from 'node:assert/strict'

export const channels = [
  'appearance',
  'frequency',
  'color',
  'structure',
  'relief',
  'roughness',
  'lighting',
]
export const media = ['luma', 'normal']
export const recipes = ['paired', 'pigment', 'contour', 'neutral']
export const rms = (a) => (a ? Math.sqrt(a.reduce((n, x) => n + x, 0)) : null)
const delta = (a, b) => (a == null || b == null ? 0 : b - a)
export function changes(before, after) {
  const gained = [],
    lost = []
  const check = (key, a, b, limit) => {
    assert.equal(a == null, b == null, key + ' changed reference coverage')
    if (a == null) return
    assert.ok(Number.isFinite(a) && Number.isFinite(b))
    // At the exact rounded boundary use the oracle's decision, computed
    // before rounding. The sphere observer stores only its numeric controls.
    const met = (v, row) => v >= limit && !row.reasons?.includes(key + '.below' + limit)
    if (!met(a, before) && met(b, after)) gained.push(key)
    if (met(a, before) && !met(b, after)) lost.push(key)
  }
  for (const [i, label] of channels.entries()) check(label, before.scores[i], after.scores[i], 80)
  check('emss', before.emss, after.emss, 90)
  check('sphere', before.sphere, after.sphere, 90)
  for (const [i, label] of ['sphereAppearance', 'sphereLighting'].entries())
    check(label, before.sphereLight?.[i], after.sphereLight?.[i], 80)
  assert.equal(before.status === 'incomplete', after.status === 'incomplete')
  if (before.status === 'pass' && after.status !== 'pass') lost.push('pass')
  if (before.status !== 'pass' && after.status === 'pass') gained.push('pass')
  return { gained, lost }
}
export function compact(row, spectrum) {
  if (!spectrum)
    return {
      status: row.status,
      emss: row.emss,
      scores: row.scores,
      reasons: row.reasons,
      sphere: row.sphere,
      sphereLight: row.sphereLight,
    }
  return {
    status: row.status,
    emss: row.emss,
    scores: row.scores,
    reasons: row.reasons,
    p90: row.p90,
    tv: media.map((k) => row.diagnostics[k + 'EnergyTV'] ?? null),
    rms: media.map((k) => rms(spectrum[k])),
  }
}
export function baseline(id, maps) {
  const { source, samples } = maps.spectra.get(id)
  const prev = maps.original.get(id).samples[1]
  assert.equal(samples[1].raw, prev.raw)
  return {
    raw: prev.raw,
    source: media.map((k) => rms(source[k])),
    large: compact(prev, samples[1]),
    small: compact(maps.summary.get(id).measurement),
  }
}

// Each face is checked on the source grid and the earlier 128 square coupon.
// A better average cannot buy the loss of a previously passed condition.
export function judge(old, next) {
  const native = changes(old.large, next.large)
  const coarse = changes(old.small, next.small)
  const reasons = [...native.lost.map((x) => '1k.' + x), ...coarse.lost.map((x) => '128.' + x)]
  const high = delta(old.large.emss, next.large.emss)
  const low = delta(old.small.emss, next.small.emss)
  const freq = old.large.tv.map((v, i) => -delta(v, next.large.tv[i]))
  const gain = freq[0] + freq[1]
  if (next.cross) reasons.push('coupling')
  if (next.unstable) reasons.push('finish')
  if (high < -0.0001) reasons.push('lower.1k')
  // Include both the normal and brightness errors. The small numerical
  // tolerance is below one unit in the stored seventh significant digit.
  for (const [j, key] of media.entries()) {
    if (freq[j] < -1e-7) reasons.push('lower.' + key)
    const ref = old.source[j]
    if (!ref) continue
    const error = (x) => Math.abs(x.large.rms[j] - ref) / ref
    if (error(next) > Math.max(0.35, error(old) + 0.14)) reasons.push('amplitude.' + key)
  }
  if (low < -1.25) reasons.push('lower.128')
  if (
    old.large.emss === null &&
    next.large.scores.some((v, i) => v !== null && v < old.large.scores[i] - 0.0001)
  )
    reasons.push('partial')
  if (gain < 0.001 && !native.gained.length && !coarse.gained.length) reasons.push('noGain')
  if (low < 0 && high + 0.25 * low < 0) reasons.push('tradeoff')
  const rank = [
    Number(native.gained.includes('pass')),
    native.gained.length,
    Number(coarse.gained.includes('pass')),
    high + 3.5 * gain + 0.25 * low + 0.35 * coarse.gained.length,
    gain,
    low,
    -next.steps,
    -next.serial,
  ]
  return { reasons, native, coarse, rank }
}
export function better(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}
export function choose(base, items, skipped = new Set()) {
  const identity = items.find((v) => v.stage === 'p4' && v.recipe === 'neutral')
  assert.ok(identity && identity.raw === base.raw, 'A certified unchanged option is required')
  assert.deepEqual(identity.small, base.small)
  assert.deepEqual(identity.large, base.large)
  let selected = identity,
    rank = null
  for (const item of items) {
    if ((item.recipe === 'neutral' && item.stage !== 'p7') || item.raw === base.raw) continue
    if (skipped.has(item.serial)) continue
    const decision = judge(base, item)
    if (!decision.reasons.length && (!rank || better(decision.rank, rank))) {
      selected = item
      rank = decision.rank
    }
  }
  return selected
}
