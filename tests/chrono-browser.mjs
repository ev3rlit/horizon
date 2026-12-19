import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'
import { chromium } from 'playwright'

// Only duration arithmetic belongs to the common game bundle. A calendar or an
// explicit time-zone request loads the Temporal implementation and TZif table.
const compile = (contents) =>
  build({
    stdin: { contents, resolveDir: process.cwd() },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    target: 'es2023',
    metafile: true,
  })
const simple = await compile(`
  import { duration, at } from 'everlight-engine/composition'
  globalThis.rule = at(duration('1m'))
`)
assert.ok(Object.keys(simple.metafile.inputs).some((name) => name.endsWith('chrono/units.js')))
assert.equal(
  Object.keys(simple.metafile.inputs).some((name) =>
    /zoneinfo|temporal-polyfill|node_modules\/yaml\//.test(name),
  ),
  false,
)

const bundle = await compile(`
  import { calendar, clock, compileClock, difference, duration, format, inZone, instant, rate, shift } from 'everlight-engine/time'
  import { declarationReader } from 'everlight-engine/authoring'
  import { querySchema, openCatalogs } from 'everlight-engine/game-data'
  import data from 'everlight-engine/data/catalog.json'
  import { compileGame, game, entity, component, when, at, boost, ref, frequency, increment, restoreGame } from 'everlight-engine/composition'

  const midday=instant('2025-03-08T17:00:00Z',inZone('America/New_York'))
  const tomorrow=instant(midday, calendar({days:1}))
  const start=instant('2026-12-19T08:00:00+09:00',inZone('Asia/Seoul'))
  const plan=compileClock(clock(start,rate('1h')))
  const epoch=instant('2000-01-01T00:00:00.000000123Z',inZone('Asia/Seoul'))
  const history=compileClock(clock(epoch,rate('8765h49m12s')))
  const cycle=history.timeAt(history.elapsedAt(instant(epoch,calendar({years:400}))))
  const exact=instant(start,shift('1ns'))
  const sky=declarationReader(openCatalogs).json(JSON.stringify(data))
  const front=sky.one(declarationReader(querySchema.parse).yaml(${JSON.stringify(readFileSync('works/data/romsdalen.query.yaml', 'utf8'))}))
  const dawn=plan.elapsedAt(instant(start,shift('2h')))
  const run=compileGame(game(entity('Sky',component('cover',0.5),
     when(at(dawn),boost('cover',front.clouds,duration('1s500ms')))))).create()
  const cover=run.reader(ref('Sky','cover'))
  const snapshots=[0,2,3.5].map(t=>{run.advanceTo(t);return cover()})
  const pulses=compileGame(game(entity('Lens',component('samples',0),
     when(frequency(60000,duration('1001s')),increment('samples',1))))).create()
  pulses.advanceTo(403.015)
  const resumed=restoreGame(JSON.parse(JSON.stringify(pulses.snapshot())))
  const samples=[1000.999999,1001].map(t=>{
    resumed.advanceTo(t)
    return resumed.read(ref('Lens','samples'))
  })
  resumed.dispose()
  pulses.dispose()
  globalThis.fixture={
    samples,
    hour:plan.timeAt(dawn).Format('15:04:05 MST'),
    cycle:cycle.Format('2006-01-02 15:04:05.000000000 MST'),
    exact:format(exact), next:format(tomorrow), elapsed:difference(tomorrow,midday).Hours(),
    front:front.id, frozen:Object.isFrozen(front), snapshots
  }
`)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
})
try {
  for (const timezoneId of ['UTC', 'Asia/Seoul', 'America/Los_Angeles']) {
    const ctx = await browser.newContext({ timezoneId, offline: true })
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => errors.push(r.url()))
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    assert.deepEqual(errors, [])
    assert.deepEqual(await page.evaluate(() => globalThis.fixture), {
      hour: '10:00:00 KST',
      cycle: '2400-01-01 09:00:00.000000123 KST',
      exact: '2026-12-19T08:00:00.000000001+09:00',
      next: '2025-03-09T12:00:00-04:00',
      elapsed: 23,
      front: 'ValleyOpening',
      frozen: true,
      snapshots: [0.5, 0.26, 0.5],
      samples: [59999, 60000],
    })
    console.log(
      'PASS offline browser ·',
      timezoneId,
      '· catalog, clock, DST, ECS and 60000/1001 Hz restore',
    )
    await ctx.close()
  }
} finally {
  await browser.close()
}
