import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import * as operation from 'everlight-engine/operation'
import { fullWind, selectedWind, windSelection, windSource } from './wind.ts'
import { sway, flutter, gust } from './wind.generated.js'

test('Blade and leaf positions use the checked wind expressions with only their own inputs', async () => {
  const selection = windSelection()
  assert.deepEqual(
    selection.providers.map(({ id, version }) => [id, version]),
    [['math.sin', 1]],
  )
  const selected = selectedWind()
  const wind = fullWind()
  assert.equal(windSource(selected), windSource(wind))
  assert.equal(await readFile(new URL('./wind.generated.js', import.meta.url), 'utf8'), windSource())
  for (const [x, z, t, phase, span] of [
    [0, 0, 0, 0, 0],
    [-14, 37, 1.26, 3.2, 0.02],
    [39, -23, 86.5, -1.2, 0.3],
  ]) {
    const values = { gust: gust(x, z, t, phase), sway: sway(x, z, t), flutter: flutter(t, phase, span) }
    for (const { name, plan } of [...wind, ...selected]) {
      const result = operation.execute(plan, { inputs: { x, z, t, phase, span } })
      assert.deepEqual(result, { ok: true, value: values[name] })
    }
  }
})

test('A valid Operation outside the JS and GLSL subset cannot be baked', () => {
  const result = operation.compile(operation.math.cos(0))
  assert.ok(result.ok)
  assert.throws(
    () => windSource([{ name: 'sway', plan: result.value }]),
    /Unsupported wind expression in sway/,
  )
})

test('The wind emitter accepts only the linked sin version and its declared options', () => {
  const [{ name, plan }] = fullWind()
  for (const change of [{ version: 2 }, { options: { unit: 'degrees' } }]) {
    const document = structuredClone(plan.document)
    Object.assign(document.value.args[1], change)
    assert.throws(() => windSource([{ name, plan: { document } }]), /Unsupported wind expression/)
  }
})
