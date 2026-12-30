import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { execute } from 'everlight-engine/operation'
import { wind, windSource } from './wind.ts'
import { sway, flutter, gust } from './wind.generated.js'

test('Blade and leaf positions use the checked wind expressions with only their own inputs', async () => {
  assert.equal(await readFile(new URL('./wind.generated.js', import.meta.url), 'utf8'), windSource())
  for (const [x, z, t, phase, span] of [
    [0, 0, 0, 0, 0],
    [-14, 37, 1.26, 3.2, 0.02],
    [39, -23, 86.5, -1.2, 0.3],
  ]) {
    const values = { gust: gust(x, z, t, phase), sway: sway(x, z, t), flutter: flutter(t, phase, span) }
    for (const { name, plan } of wind) {
      const result = execute(plan, { inputs: { x, z, t, phase, span } })
      assert.deepEqual(result, { ok: true, value: values[name] })
    }
  }
})
