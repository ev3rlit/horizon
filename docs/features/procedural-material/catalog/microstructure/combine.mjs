// Last numerical method of proposal 6. Pick one *compatible* pair of
// coefficients from the isolated development measurements. Never mix
// layouts, tone curves, or reference images. Score the whole graph again.
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { judge, baseline } from './decision.mjs'
import * as maps from './prior.mjs'

export const compatible = ['p4', 'p5', 'p6', 'n5', 'n4']
const lightKeys = ['lumaDetail', 'lumaSizeM', 'lumaGain', 'fade', 'pigment']
export function combine(light, shape) {
  for (const input of [light, shape]) {
    assert.ok(!input.region && !input.registration && !input.toneCurve && !input.grainStretch)
  }
  assert.ok(
    !light.normalDepthM &&
      !light.restoreM &&
      !light.foundation &&
      light.reliefGain === 1 &&
      !light.datumM,
  )
  assert.equal(shape.lumaDetail, 0)
  const merged = { ...shape }
  for (const k of lightKeys) {
    if (Object.hasOwn(light, k)) merged[k] = light[k]
    else delete merged[k]
  }
  return merged
}

export function combinationPlan({ id, tests }, queue) {
  const groups = tests.filter((t) => compatible.includes(t.stage))
  const base = baseline(id, maps)
  if (base.large.emss == null || base.small.emss == null) return null
  const params = (row) => queue[row.serial - 1].params
  function axis(i) {
    let best,
      score = -Infinity
    for (const t of groups) {
      const row = t.items[i + 1]
      if (row.raw === base.raw || row.large.tv[i] == null) continue
      const delta = base.large.tv[i] - row.large.tv[i]
      if (delta <= 0.001 || judge(base, row).reasons.length) continue
      const utility =
        18 * delta + row.large.emss - base.large.emss + 0.45 * (row.small.emss - base.small.emss)
      if (utility > score) {
        score = utility
        best = row
      }
    }
    return best
  }
  const pigment = axis(0),
    contour = axis(1)
  if (!pigment || !contour || pigment.stage === contour.stage) return null
  const neutral = groups.find((t) => t.stage === 'p4').items[3]
  const paired = combine(params(pigment), params(contour))
  if (groups.some((t) => isDeepStrictEqual(paired, params(t.items[0])))) return null
  return {
    donors: { pigment, contour, neutral },
    settings: { paired, pigment: params(pigment), contour: params(contour), neutral: params(neutral) },
  }
}

export function plans(data, queue) {
  return new Map(
    data.map((record) => [record.id, combinationPlan(record, queue)]).filter(([, item]) => item),
  )
}
