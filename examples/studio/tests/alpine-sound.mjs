import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { desktop, packagedHash } from '../../../tests/desktop.mjs'
import { attachAudioProbe, enableAmbience } from './player-sound-probe.mjs'
import { sites } from './alpine-cases.mjs'
const out = process.env.OUT ?? 'artifacts/alpine-sound'
process.env.EVERLIGHT_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json', 'utf8')).binary
await mkdir(out, { recursive: true })
const report = {}
for (const [i, id] of sites.entries()) {
  const world = JSON.parse(await readFile('examples/studio/worlds/' + id + '.json', 'utf8'))
  const args = [
    '--player',
    '--world=' + id + '.json',
    '--gate',
    '--bookmark=' + (i ? 'riverside' : 'cushion'),
  ]
  report[id] = await desktop(args, async ({ app, page, size }) => {
    await size(1152, 600)
    await page.waitForFunction((n) => document.title.endsWith(n), world.name)
    // Packaged Electron's file: resources can be absent from resource
    // timing. Ask V8 for the modules actually parsed in this Player window.
    const modules = []
    const cdp = await page.context().newCDPSession(page)
    cdp.on('Debugger.scriptParsed', ({ url }) => {
      const name = url.split('/').pop()
      if (/^(wind|water)-.+\.js$/.test(name)) modules.push(name)
    })
    await cdp.send('Debugger.enable')
    const chunks = () => [...modules].sort()
    assert.deepEqual(chunks(), [])
    await attachAudioProbe(page)
    const info = () => page.evaluate(() => window.fieldInfo())
    const k = page.keyboard
    await k.press('i')
    const hud = page.locator('#hud')
    await hud.filter({ hasText: '환경음 꺼짐' }).waitFor()
    const [first] = await enableAmbience(page, !!i)
    assert.equal(first.state, 'running')
    assert.equal(first.loops.length, i + 1)
    for (const [index, { seconds, channels }] of first.loops.entries()) {
      assert.ok(Math.abs(seconds - [51, 37][index]) < 0.05)
      assert.equal(channels, 2)
    }
    const loaded = chunks()
    assert.equal(loaded.length, i + 1)
    await hud.filter({ hasText: '환경음 켜짐' }).waitFor()
    await k.press('v')
    await hud.filter({ hasText: '식생 · 이끼층만' }).waitFor()
    const sameWorld = await info()
    assert.equal(sameWorld.length, 1)
    assert.equal(sameWorld[0].state, 'running')
    const samples = []
    for (let n = 0; n < 9; n++) {
      await delay(105)
      samples.push((await info())[0].rms)
    }
    assert.ok(Math.min(...samples) > 0.0008 && Math.max(...samples) < 0.3)
    await k.press('m')
    await hud.filter({ hasText: '환경음 꺼짐' }).waitFor()
    await page.waitForFunction(() => window.fieldInfo().every((e) => e.state === 'closed'))
    const again = await enableAmbience(page, !!i)
    assert.deepEqual(
      again.map((r) => r.state),
      ['closed', 'running'],
    )
    assert.deepEqual(chunks(), loaded)
    await k.press('7')
    await page.waitForFunction(() => document.title.endsWith('Namib Sand Sea'))
    await page.waitForFunction(() => window.fieldInfo().every((e) => e.state === 'closed'))
    await k.press('m')
    await page.locator('#notice').filter({ hasText: '고산 초지 월드' }).waitFor()
    await cdp.detach()
    const after = await info()
    assert.deepEqual(
      after.map((r) => r.state),
      ['closed', 'closed'],
    )
    const result = { sha256: await packagedHash(app), loaded, first, samples, after }
    console.log(
      'PASS',
      id,
      loaded,
      samples.map((n) => n.toFixed(4)),
    )
    return result
  })
  await writeFile(join(out, 'sound.json'), JSON.stringify(report, null, 2) + '\n')
}
