import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { driver } from '../profile'
import { sourceFor } from '../builds'
import { choice, coverage, inputs, timerPage, visits } from './cost-plan'
test('only the clock is from the same revision in both timed variants', async () => {
  const keys = new Set<string>()
  for (const [id, version] of Object.entries(inputs)) {
    const { plugin, info } = sourceFor('baseline', 180, version.revision, timerPage)
    const built = await build({
      entryPoints: ['examples/rendering/graphics/page.ts'],
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      tsconfig: 'examples/rendering/tsconfig.json',
      plugins: [plugin],
    })
    const code = built.outputFiles[0].text
    assert(code.includes('startFloorClock') && code.includes('Timed frame read back an image'))
    assert.equal(code.includes('moving_highlights('), id === 'B')
    assert.equal(info.timerPage, timerPage)
    assert.equal(info.revision, version.revision)
    assert(info.script)
    keys.add(info.script)
  }
  assert.equal(keys.size, 2)
  assert.equal(driver.name, 'default')
})
test('fundamental cost pairs and the separate AB/BA visits cannot be pooled', () => {
  assert.equal(visits.map((v) => (choice(v).name === 'approach' ? 'A' : 'B')).join(''), 'ABBAABBAABABBA')
  const rows = Array.from({ length: 168 }, (_, seq) => ({ seq, timing: { gpu: 1 as number | null } }))
  assert.deepEqual(coverage(rows, false), [60, 60])
  for (const seq of [72, 73, 74]) rows[seq].timing.gpu = null
  assert.deepEqual(coverage(rows, false), [57, 60])
  assert.throws(() => coverage(rows, true), /halves/)
  rows[75].timing.gpu = null
  assert.throws(() => coverage(rows, false), /halves/)
  assert.throws(() => coverage(rows.slice(1), false))
})
