import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse } from 'yaml'
import { compileWorlds } from 'everlight-engine/worlds'
import { onSite } from './multi-world-browser-kit.mjs'

const plan = compileWorlds(parse(await readFile('examples/multi-world-runtime/project.yaml', 'utf8')))
function compare(saved, actual) {
  const solo = plan.create()
  try {
    const h = solo.restore(saved, 'control')
    const steps = actual.clock.steps - saved.clock.steps
    assert.ok(steps > 0)
    solo.step(h, steps)
    assert.deepEqual(JSON.parse(JSON.stringify(solo.snapshot(h).simulation)), actual.simulation)
    return steps
  } finally {
    solo.close()
  }
}

function summarize(samples) {
  const ordered = samples.slice().sort((a, b) => a - b)
  const q = (n) => ordered[Math.ceil(ordered.length * n) - 1]
  return { samples: ordered.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1) }
}

// Use the display clock as observed. No clock injection, FPS cap or assumed
// refresh interval. RAF intervals are not device execution timestamps.
await onSite('render', async ({ page, click, cli, report, save, capture, mark }) => {
  const warmup = 30,
    samples = 120,
    repeats = 3
  const visible = (selector) => page.locator(selector).waitFor()
  async function pause(status) {
    await click('#pause-game')
    await visible('#field[data-state="' + status + '"]')
  }
  async function sample() {
    return page.evaluate(
      ({ warmup, samples }) =>
        new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('presentation stopped')), 60000)
          const rows = []
          function observe(now) {
            rows.push({
              now,
              battle: Number(document.querySelector('#battle-time').dataset.time),
              preview: Number(document.querySelector('#preview-time').dataset.time),
            })
            if (rows.length <= warmup + samples) requestAnimationFrame(observe)
            else {
              clearTimeout(timeout)
              resolve(rows.slice(warmup))
            }
          }
          requestAnimationFrame(observe)
        }),
      { warmup, samples },
    )
  }
  await page.waitForFunction(() => Number(document.querySelector('#battle-time').dataset.time) >= 0.5)
  await pause('paused')
  await click('#save-game')
  await visible('#restore-game:enabled')
  const saved = await cli(['snapshot', 'game@1'])
  const first = await report('baseline')
  assert.equal(first.created.devices, 1, 'WebGL2 required')
  const modes = ['duel', 'duelAndPreview', 'extraCamera']
  const observations = []
  let last
  for (let round = 0; round < repeats; round++) {
    for (let i = 0; i < modes.length; i++) {
      const mode = modes[(i + round) % modes.length]
      const extra = mode === 'extraCamera'
      const portrait = mode !== 'duel'
      const show = await page.locator('#equipment').isVisible()
      if (portrait !== show) await click(show ? '#hide-preview' : '#reopen')
      const inset = await page.locator('#inset').isVisible()
      if (inset !== extra) await click('#toggle-camera')
      await click('#restore-game')
      const starting = await cli(['list'])
      const game = starting.worlds.find((w) => w.handle.id === 'game')
      const address = 'game@' + game.handle.generation
      assert.equal(game.steps, saved.clock.steps)
      assert.deepEqual(await cli(['snapshot', address]), saved)
      await pause('running')
      const frames = await sample()
      await pause('paused')
      last = await cli(['snapshot', address])
      const steps = compare(saved, last)
      const measured = await report('pass-' + round + '-' + mode)
      const profile = measured.simulation.find((w) => w.id === 'game').profile
      assert.equal(measured.stats.references, 2 * (1 + Number(extra) + Number(portrait)))
      assert.equal(measured.stats.resources, 2)
      assert.equal(
        measured.created.targets - measured.released.targets,
        Number(extra) + Number(portrait),
      )
      assert.equal(measured.created.devices, 1)
      assert.equal(profile.ticks.count, steps)
      assert.ok(profile.frames.count >= samples * (extra ? 2 : 1))
      assert.equal(profile.errors, 0)
      assert.ok(frames.at(-1).battle > frames[0].battle)
      assert.ok(frames.at(-1).preview > frames[0].preview)
      assert.ok(measured.render.triangles > 0)
      if (!round) await capture('layout-' + mode)
      observations.push({ round, mode, address, steps, frames, profile, render: measured.render })
      await save('observations', { warmup, samples, repeats, observations })
    }
  }
  const configurations = modes.map((mode) => {
    const rows = observations.filter((t) => t.mode === mode)
    const intervals = rows.flatMap(({ frames }) => frames.slice(1).map((f, i) => f.now - frames[i].now))
    assert.equal(intervals.length, samples * repeats)
    assert.ok(intervals.every((ms) => ms > 0))
    const { draws, triangles } = rows[0].render
    return { mode, intervalMs: summarize(intervals), draws, triangles, steps: rows.map((t) => t.steps) }
  })
  assert.ok(configurations[0].draws < configurations[1].draws)
  assert.ok(configurations[1].draws < configurations[2].draws)
  await save('display', { warmup, samples, repeats, configurations })
  // Explicit device failure test, separate from the user journey and timings.
  // Drop the real WebGL context without changing the game, its clock or RNG.
  if (!(await page.locator('#equipment').isVisible())) await click('#reopen')
  const address = observations.at(-1).address
  const ext = await page.evaluateHandle(() =>
    document.querySelector('#gpu').getContext('webgl2').getExtension('WEBGL_lose_context'),
  )
  assert.ok(await ext.evaluate((handle) => !!handle), 'WEBGL_lose_context is required for this test')
  mark('inject context loss')
  await ext.evaluate((handle) => handle.loseContext())
  await visible('#tactics')
  await visible('#portrait-flat svg')
  await capture('device-lost')
  const lost = await report('lost')
  assert.equal(lost.stats.references, 0)
  assert.equal(lost.stats.resources, 0)
  assert.deepEqual(await cli(['snapshot', address]), last)
  mark('restore context')
  await ext.evaluate((handle) => handle.restoreContext())
  await ext.dispose()
  await visible('#toggle-map:enabled')
  await page.locator('#tactics').waitFor({ state: 'hidden' })
  await capture('device-restored')
  const restored = await report('restored')
  assert.ok(restored.render.draws > 0)
  assert.ok(restored.stats.references >= 4)
  assert.deepEqual(await cli(['snapshot', address]), last)
  assert.ok(
    restored.simulation.find((w) => w.id === 'preview').time >
      lost.simulation.find((w) => w.id === 'preview').time,
  )
  await click('#finish')
  await visible('#loading button')
  const released = JSON.parse(await page.locator('body').getAttribute('data-final'))
  await save('released', released)
  assert.ok(Object.values(released.stats).every((n) => n === 0))
  assert.deepEqual(released.created, released.released)
  assert.equal(released.render.textures + released.render.geometries, 0)
  return {
    device: first.device,
    warmup,
    samples,
    repeats,
    configurations,
    recovered: true,
    final: released.stats,
  }
})
