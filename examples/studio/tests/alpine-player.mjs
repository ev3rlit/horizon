// Drive the shipped Player. The comparison must survive an arbitrary free
// camera, not just a reload of the bookmark specified at startup.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { desktop, packagedHash } from '../../../tests/desktop.mjs'
import { measureRGB, compare } from '../../../tests/pixels.mjs'
import { sites } from './alpine-cases.mjs'

const out = process.env.OUT ?? 'artifacts/alpine-player'
await mkdir(out, { recursive: true })
process.env.EVERLIGHT_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json', 'utf8')).binary
const results = {}
const labels = ['기존 인스턴스 초지', '피복 0', '표면 피복', '이끼 둔덕', '9겹 셸', '이끼층만']
const original = '월드 원본'
for (const [i, id] of sites.entries()) {
  const world = JSON.parse(await readFile('examples/studio/worlds/' + id + '.json', 'utf8'))
  const bookmark = i ? 'riverside' : 'cushion'
  const index = world.bookmarks.find((b) => b.id === bookmark).frame
  const take = (key) => join(out, id + '-' + key + '.png')
  const report = await desktop(
    ['--player', '--world=' + id + '.json', '--bookmark=' + bookmark, '--gate'],
    async ({ app, page, size, capture }) => {
      await size(1152, 600)
      await page.waitForFunction((n) => document.title.endsWith(n), world.name)
      await page.waitForFunction(() => document.querySelector('canvas').width === 1152)
      const keyboard = page.keyboard
      await keyboard.press('i')
      const hud = page.locator('#hud')
      const wait = async (label, ground = false) => {
        await hud.filter({ hasText: '식생 · ' + label }).waitFor()
        const text = await hud.innerText()
        assert.match(text, new RegExp('#' + index + '\\b'))
        if (ground) assert.ok(text.includes('지표 추적 1.70 m'))
        assert.equal(await page.locator('#error').textContent(), '')
      }
      const toggle = async (key, label, ground = false) => {
        await keyboard.press(key)
        await wait(label, ground)
      }
      await wait(original)
      const values = { app: await packagedHash(app), bookmark, index, passes: [] }
      const initial = await capture(take('original'))
      await toggle('v', labels.at(-1))
      const trace = await capture(take('trace'))
      values.blades = measureRGB(initial, trace)
      assert.ok(values.blades.p99 > 3)
      await toggle('v', original)
      values.restored = compare(initial, await capture(take('restored')))
      await toggle('v', labels.at(-1))
      let last = trace
      for (const [j, label] of labels.entries()) {
        await toggle('Shift+v', label)
        const next = await capture(take('layer' + j))
        const difference = measureRGB(last, next)
        assert.ok(difference.max > 0)
        values.passes.push({ label, difference })
        last = next
      }
      values.loop = compare(trace, last)
      await toggle('v', original)
      // A manual camera and a selected probe pair must both remain reversible.
      await keyboard.press('t')
      await wait(original, true)
      const canvas = page.locator('canvas')
      const box = await canvas.boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2 + 94, box.y + box.height / 2 - 36, { steps: 14 })
      await page.mouse.up()
      await keyboard.down('w')
      await delay(480)
      await keyboard.up('w')
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))),
      )
      const moved = await capture(take('walk'))
      values.movement = measureRGB(initial, moved)
      assert.ok(values.movement.p99 > 12)
      await toggle('Shift+v', labels[0], true)
      const reference = await capture(take('walk-instances'))
      values.control = measureRGB(reference, moved)
      assert.ok(values.control.p99 > 3)
      await toggle('v', original, true)
      values.walkRestored = compare(moved, await capture(take('walk-restored')))
      await toggle('v', labels[0], true)
      values.walkProbe = compare(reference, await capture(take('walk-probe')))
      // Loading a world must discard the experiment even if we leave it active.
      if (!i) {
        await keyboard.press('7')
        await page.waitForFunction(() => document.title.endsWith('Namib Sand Sea'))
        await keyboard.press('v')
        await page.locator('#notice').filter({ hasText: '이 월드에는 이끼층이 없습니다.' }).waitFor()
        assert.ok(!(await hud.innerText()).includes('식생 ·'))
        await keyboard.press('8')
        await page.waitForFunction((n) => document.title.endsWith(n), world.name)
        await hud.filter({ hasText: '식생 · 월드 원본' }).waitFor()
        await keyboard.press('v')
        await hud.filter({ hasText: '식생 · 이끼층만' }).waitFor()
      }
      return values
    },
  )
  console.log(
    'PASS',
    id,
    'restored, loop, walk, probe (max)',
    ...[report.restored, report.loop, report.walkRestored, report.walkProbe].map((x) => x.max),
  )
  results[id] = report
  await writeFile(join(out, 'player.json'), JSON.stringify(results, null, 2) + '\n')
}
