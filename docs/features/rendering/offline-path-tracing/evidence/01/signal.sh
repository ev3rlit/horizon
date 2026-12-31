#!/usr/bin/env bash
# Use only the first JS block (§5.1) from the proposal. Exercise its actual functions in memory.
set -eu -o pipefail
{
  awk '/^```js$/{code=1; next} /^```$/ && code {exit} code' docs/features/rendering/offline-path-tracing.ko.md
  cat <<'JS'
import { createHash } from 'node:crypto'
import { field, surface, sampleMaterial } from '@everlight/rendering/material'
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x-a)/(b-a)))
  return t*t*(3-2*t)
}
// Separate scalar calculation of render.ts scan_field. No WGSL is executed here.
function expected(phase, normalized) {
  const gap = phase - normalized
  const fade = smooth(0,0.026,phase) * (1 - smooth(0.86,1,phase))
  return [1 - smooth(0.00045,0.0035,Math.abs(gap)), smooth(-0.002,0.016,gap),
    Math.exp(-Math.abs(gap)*63)].map(x => x*fade)
}
const weight = w => F.length(F.join(F.distance(0,-60), F.multiply(F.subtract(F.altitude(),72),w)))
const configs = [
  ['ground64', sandWave, 64, d => [d, 5, 0]],
  ['ground80', sweep(ground,80,desertPhase), 80, d => [d, 5, 0]],
  ['shaft066', towerWave, 108 / 0.66, d => [0, 72+d, -60]],
  ['shaft1', sweep(weight(1),108,loop(tower.duration)), 108, d => [0, 72+d, -60]],
]
const skin = surface.of({ roughness: field.input('survey.front') })
function examine([name, wave, reach, place]) {
  let maxAbs = 0
  function measure(time) {
    const phase = (time / 12) % 1
    const sample = ['front','passed','halo'].map(k => evaluateField(wave[k], {
      inputs: { 'time.seconds': time, 'survey.gain': 1 }
    }))
    return [0, 0.42, phase, phase+0.002, phase-0.009].map(r => {
      const normalized = Math.max(0,r)
      const point = place(normalized*reach)
      const values = sample.map(fn => fn(...point))
      const ref = expected(phase, normalized)
      values.forEach((actual,i) => { maxAbs = Math.max(maxAbs, Math.abs(actual-ref[i])) })
      return values
    })
  }
  const frames = Array.from({length:288},(_,i) => i/24)
  const forward = frames.map(measure)
  const reverse = [...frames].reverse().map(measure).reverse()
  assert.deepEqual(forward, reverse)
  assert.deepEqual(measure(12), forward[0])
  const at = measure(7.68)
  const viaScalar = sampleMaterial(skin,[0,0],0.0005,{'survey.front':at[3][0]}).roughness
  assert.ok(Math.abs(viaScalar - at[3][0]) < 1e-12)
  assert.equal(at[2][0],1)
  assert.ok(maxAbs < 1e-10)
  return {
    name, frames: frames.length, reverseIdentical: true, maxAbs,
    frame184m: reach * (184/288), stillCentreM: reach * 0.64, atCentre: at[2],
    atOffset: at[3], viaScalar, digest: createHash('sha256').update(JSON.stringify(forward)).digest('hex'),
  }
}
console.log(JSON.stringify(configs.map(examine),null,2))
JS
} | node --import tsx --input-type=module
