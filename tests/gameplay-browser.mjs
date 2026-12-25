import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { build } from 'esbuild'
import { chromium, firefox, webkit } from 'playwright'
import { restoreGame } from '../packages/engine/src/composition/index.ts'
import { spells } from '../packages/engine/src/gameplay/index.ts'
import { arena, cast, module as engine, options } from '../examples/phoenix/arena.ts'
import { AncientFireRitual, FireRitual } from '../examples/phoenix/ritual.ts'

// The browser receives JSON and the built public entry points only. Neither
// the authoring example nor the Node-side test harness is in the bundle.
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import { restoreGame } from 'everlight-engine/composition'
      import { AbilityRuntime } from 'everlight-engine/gameplay'
      import { readAbility, inspect } from 'everlight-engine/gameplay/spells'
      const engine = AbilityRuntime.processor()
      globalThis.resume = ({ recipe, checkpoint, hit }) => {
        const definition = inspect(readAbility(JSON.parse(recipe))).definition
        const events = []
        const run = restoreGame(JSON.parse(checkpoint), { onNotice: n => events.push(n) }, {processors:[engine]})
        const mage = run.processor(engine).actor('Mage')
        if (hit) {
          const result = mage.send({tag:'Hit.Physical'})
          if (result.status !== 'Succeeded' || result.notificationErrors.length)
            throw Error(JSON.stringify(result))
        }
        run.advanceTo(6.5)
        const result = JSON.stringify({ definition, events, checkpoint: run.snapshot() })
        run.dispose()
        return result
      }
    `,
  },
  bundle: true,
  write: false,
  minify: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2023',
})

const serial = (data) => JSON.parse(JSON.stringify(data))
const engines = [chromium, firefox, webkit]
const names = process.argv.slice(2)
for (const name of names.length ? names : ['chromium']) {
  const engineType = engines.find((entry) => entry.name() === name)
  assert.ok(engineType, 'Expected chromium, firefox or webkit, got ' + name)
  const browser = await engineType.launch(
    engineType === chromium
      ? {
          channel:
            process.env.CHROMIUM_PATH || existsSync(chromium.executablePath()) ? undefined : 'chrome',
          executablePath: process.env.CHROMIUM_PATH,
          chromiumSandbox: true,
        }
      : {},
  )
  try {
    await verify(browser, name)
  } finally {
    await browser.close()
  }
}

async function verify(browser, name) {
  for (const recipe of [FireRitual, AncientFireRitual]) {
    const source = arena(60, 300).create({ seed: 122 })
    const api = source.processor(engine)
    const start = cast(api.actor('Mage'), api.actor('Ogre'), recipe)
    assert.equal(start.status, 'Succeeded')
    assert.deepEqual(start.notificationErrors, [])
    source.advanceTo(1.65)
    const checkpoint = JSON.stringify(source.snapshot())
    source.dispose()

    for (const hit of [false, true]) {
      const context = await browser.newContext({ offline: true })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('request', (req) => errors.push(req.url()))
      await page.addScriptTag({ content: bundle.outputFiles[0].text })
      const raw = await page.evaluate((input) => globalThis.resume(input), {
        recipe: JSON.stringify(recipe),
        checkpoint,
        hit,
      })
      await context.close()
      assert.deepEqual(errors, [])
      const returned = JSON.parse(raw)
      assert.deepEqual(returned.definition, serial(spells.inspect(recipe).definition))

      const events = []
      const reference = restoreGame(JSON.parse(checkpoint), { onNotice: (n) => events.push(n) }, options)
      if (hit) {
        const result = reference.processor(engine).actor('Mage').send({ tag: 'Hit.Physical' })
        assert.equal(result.status, 'Succeeded')
        assert.deepEqual(result.notificationErrors, [])
      }
      reference.advanceTo(6.5)
      assert.deepEqual(returned.events, serial(events))
      assert.deepEqual(returned.checkpoint, serial(reference.snapshot()))

      // Finish an in-flight periodic effect and its cooldown in a fresh Node runtime.
      const resumed = restoreGame(returned.checkpoint, {}, options)
      assert.equal(resumed.nextTick, hit ? null : 7_000_000)
      resumed.advanceTo(13)
      reference.advanceTo(13)
      assert.deepEqual(serial(resumed.snapshot()), serial(reference.snapshot()))
      const actors = resumed.processor(engine)
      const ancient = recipe === AncientFireRitual
      assert.deepEqual(
        [
          actors.actor('Mage').read('Mana'),
          actors.actor('Ogre').read('Health'),
          actors.actor('Scout').read('Health'),
          actors.actor('Ally').read('Health'),
        ],
        hit ? [50, ancient ? 282 : 288, 300, 300] : ancient ? [10, 65, 200, 300] : [30, 219, 300, 300],
      )
      assert.equal(resumed.nextTick, null)
      assert.deepEqual(actors.resources(), {
        owners: 5,
        scheduled: 0,
        subscriptions: 0,
        cues: 0,
        active: 0,
        completions: 0,
      })
      reference.dispose()
      resumed.dispose()
      console.log(
        'PASS Node → offline',
        name,
        browser.version(),
        '→ Node',
        recipe.id,
        hit ? 'interrupt' : 'complete',
      )
    }
  }
}
