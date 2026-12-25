import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { desktop, shortcut } from '../../../tests/desktop.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'
import { parseWorld, plant } from 'everlight-engine/core'
import { compileExample } from '../../compile.mjs'
import { verifyExport } from './analysis-export.mjs'

const out = process.env.OUT ?? 'artifacts/analysis-map'
await mkdir(out, { recursive: true })
const observations = []
for (const [name, scale, span, heading, u, v] of [
  ['04-stokksnes', '125 m', 125, 71, 0.668, 0.897],
  ['05-landmannalaugar', '8 km', 8000, 0, 0.902, 0.457],
]) {
  let route
  const result = await desktop(
    ['--world=' + name + '.json', '--frame=0', '--gate'],
    async ({ page, size, capture }) => {
      page.setDefaultTimeout(90000)
      await size(1392, 890)
      await page.getByRole('button', { name: '지형 지도', exact: true }).waitFor()
      await page.locator('.loading').waitFor({ state: 'hidden' })
      await page.keyboard.press('m')
      const map = page.locator('.terrain-map')
      const square = map.locator('.map-square')
      const ready = () =>
        page.waitForFunction(() => document.querySelector('.map-square')?.disabled === false)
      const layers = map.getByLabel('지도 레이어')
      const area = map.locator('canvas')
      const sample = map.locator('.map-measure strong')
      const fingerprint = async () =>
        createHash('sha256')
          .update(await area.evaluate((c) => c.toDataURL()))
          .digest('hex')
      const file = (key) => out + '/' + name + '-' + key + '.png'
      await ready()
      const before = await capture(file('before'))
      await page.locator('.notice').waitFor({ state: 'hidden' })
      await map.getByRole('button', { name: scale, exact: true }).click()
      await ready()
      const start = await fingerprint()
      const info = await map.locator('output').innerText()
      const fields = {}
      for (const key of ['slope', 'aspect', 'laplacian', 'accumulation', 'exposure']) {
        await layers.selectOption(key)
        await ready()
        assert.equal(await map.locator('output').innerText(), info)
        const value = await sample.innerText()
        assert.doesNotMatch(value, /NaN|Infinity|계산 중|지도 밖/)
        const hash = await fingerprint()
        assert.notEqual(hash, start)
        assert.ok(await map.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
        fields[key] = { value, hash }
        if (key === 'accumulation') {
          assert.match(value, /셀 · /)
          // Both sample areas have a long downstream path even when the
          // pointer is rounded to a nearby CSS pixel.
          const rect = await square.boundingBox()
          await square.hover({ position: { x: u * rect.width, y: v * rect.height } })
          const points = await map.locator('.map-drainage polyline').first().getAttribute('points')
          route = points.split(' ').map((p) => p.split(',').map(Number))
          fields[key].path = route.length
          assert.ok(route.length >= 32)
        }
        await page.screenshot({ path: file(key) })
        await page.mouse.move(10, 10)
        if (key === 'exposure') {
          const wind = map.getByLabel('바람 진행 방향')
          assert.ok((await wind.locator('option:checked').innerText()).startsWith(heading + '°'))
          await wind.selectOption('180')
          await ready()
          assert.notEqual(await fingerprint(), hash)
          assert.ok(Math.abs(Number(value) + Number(await sample.innerText())) < 0.0011)
          await wind.selectOption('0')
          await ready()
          assert.equal(await fingerprint(), hash)
        }
      }
      assert.equal(new Set(Object.values(fields).map((r) => r.hash)).size, 5)
      await layers.selectOption('relief')
      await ready()
      assert.equal(await fingerprint(), start)
      await layers.selectOption('slope')
      await layers.selectOption('accumulation')
      await layers.selectOption('aspect')
      await ready()
      assert.equal(await fingerprint(), fields.aspect.hash)
      await size(1152, 750)
      assert.ok(await map.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
      await page.screenshot({ path: file('compact') })
      await size(1392, 890)
      await page.waitForFunction(() => document.querySelector('canvas').width === 1392)
      const overlay = compare(before, await capture(file('after')))
      return { name, scale, info, fields, overlay }
    },
  )
  result.baked = await verifyExport(name, span, heading, result.fields, route)
  console.log(result)
  observations.push(result)
}
// The inspector edits a persistent generator setting. Only its candidates
// should change, independently of which diagnostic layer was last viewed.
const saved = resolve(out, 'windward.json')
const open = async (page, size) => {
  await size(1392, 890)
  await page.waitForFunction(() => document.title.endsWith('Stokksnes'))
  await page.locator('.loading').waitFor({ state: 'hidden' })
}
const edited = await desktop(
  ['--world=04-stokksnes.json', '--frame=0', '--gate'],
  async ({ page, app, size, capture }) => {
    await open(page, size)
    const before = await capture(out + '/meadow-original.png')
    const button = (name) => page.getByRole('button', { name, exact: true })
    await button('속성 (I)').click()
    await button('생성').click()
    await page.getByLabel('생성기 선택').selectOption('windward')
    const slider = page.getByRole('slider', { name: '풍상면 밀도 감소' })
    assert.equal(await slider.inputValue(), '0')
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    }, saved)
    await slider.fill('1')
    await page.locator('#surface > canvas').focus()
    await page.keyboard.press(shortcut + 's')
    await page.getByText('월드 저장 완료').waitFor()
    await button('속성 닫기').click()
    await page.waitForFunction(() => document.querySelector('canvas').width === 1392)
    const after = await capture(out + '/meadow-edited.png')
    const change = measureRGB(before, after)
    assert.ok(change.max > 24, JSON.stringify(change))
    const original = parseWorld(await readFile('examples/studio/worlds/04-stokksnes.json', 'utf8'))
    const reopened = parseWorld(await readFile(saved, 'utf8'))
    const { terrain, plants } = await compileExample(original)
    original.meadows.find((p) => p.id === 'windward').windwardThinning = 1
    assert.deepEqual(reopened, original)
    const kept = plant(reopened, terrain)
    assert.ok(kept.length < plants.length && kept.length > 0)
    const retained = new Set(kept.map((t) => t.id))
    assert.deepEqual(
      kept,
      plants.filter((t) => retained.has(t.id)),
    )
    assert.ok(plants.every((t) => retained.has(t.id) || t.id.startsWith('windward/')))
    const countPatch = (list) => list.filter((t) => t.id.startsWith('windward/')).length
    return {
      change,
      plantsBefore: plants.length,
      plantsAfter: kept.length,
      patchBefore: countPatch(plants),
      patchAfter: countPatch(kept),
    }
  },
)
const replay = await desktop(
  ['--open=' + saved, '--frame=0', '--gate'],
  async ({ page, size, capture }) => {
    await open(page, size)
    return compare(
      await readFile(out + '/meadow-edited.png'),
      await capture(out + '/meadow-reopened.png'),
    )
  },
)
console.log({ edited, replay })
await writeFile(out + '/results.json', JSON.stringify({ observations, edited, replay }, null, 2) + '\n')
