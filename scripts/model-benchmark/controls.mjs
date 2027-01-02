// Negative and positive controls use evaluator-only copies, never the submission or its reference.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
const root = resolve(process.argv[2], 'private')
const reference = join(root, 'reference')
const read = (p) => JSON.parse(readFileSync(p))
const original = read(join(reference, '512-0.json'))
const raw = readFileSync(join(reference, '512-0.f32'))
const n = 512,
  len = n * n
const source = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
const results = {}
for (const effect of ['shuffle', 'blur', 'translate']) {
  const path = join(root, 'controls', effect)
  mkdirSync(path, { recursive: true })
  const changed = source.slice()
  for (let i = 0; i < len; i++) {
    const x = i % n,
      y = Math.floor(i / n)
    if (effect === 'shuffle') changed[6 * len + i] = source[6 * len + ((i * 17389 + 23481) % len)]
    if (effect === 'blur')
      for (const channel of [0, 1, 2]) {
        let sum = 0
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++)
            sum += source[3 * (((y + dy + n) % n) * n + ((x + dx + n) % n)) + channel]
        changed[3 * i + channel] = sum / 9
      }
    if (effect === 'translate') {
      const j = y * n + ((x + 1) % n)
      for (let k = 0; k < 6; k++)
        changed[(k < 3 ? 0 : 3 * len) + 3 * i + (k % 3)] =
          source[(k < 3 ? 0 : 3 * len) + 3 * j + (k % 3)]
      for (let k = 6; k < 10; k++) changed[k * len + i] = source[k * len + j]
    }
  }
  writeFileSync(join(path, '512-0.f32'), new Uint8Array(changed.buffer))
  execFileSync(process.execPath, [
    '--import',
    'tsx',
    fileURLToPath(new URL('./measure.mjs', import.meta.url)),
    path,
    reference,
  ])
  const r = read(join(path, '512-0.json'))
  if (effect === 'shuffle') {
    assert.deepEqual(r.roughnessQ, original.roughnessQ)
    assert.ok(Math.abs(r.correlations.heightRoughness - original.correlations.heightRoughness) > 0.01)
  }
  if (effect === 'blur') {
    assert.ok(r.luminance.sd.micro < original.luminance.sd.micro)
    assert.deepEqual(r.height.sd, original.height.sd)
  }
  if (effect === 'translate') {
    assert.deepEqual(r.rgbQ, original.rgbQ)
    assert.notEqual(r.luminance.sd.micro, original.luminance.sd.micro)
  }
  results[effect] = {
    heightRoughness: r.correlations.heightRoughness,
    lumaMicro: r.luminance.sd.micro,
    roughnessQ: r.roughnessQ,
  }
}
writeFileSync(
  join(root, 'controls', 'checks.json'),
  JSON.stringify(
    {
      reference: {
        heightRoughness: original.correlations.heightRoughness,
        lumaMicro: original.luminance.sd.micro,
        roughnessQ: original.roughnessQ,
      },
      ...results,
    },
    null,
    2,
  ),
)
console.log('3 metric controls passed')
