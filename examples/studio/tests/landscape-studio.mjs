import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { desktop, shortcut } from '../../../tests/desktop.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'
import { parseWorld, terrainProbe } from 'everlight-engine/core'
import { compileExample } from '../../compile.mjs'
import { worlds } from './landscape-host.mjs'

const dir = resolve(process.env.OUT ?? 'artifacts/landscape-studio')
await mkdir(dir, { recursive: true })
const results = {}
for (const id of worlds) {
  const original = parseWorld(await readFile('examples/studio/worlds/' + id + '.json', 'utf8'))
  const desert = original.terrain.profile === 'desert'
  const target = structuredClone(original)
  const { terrain } = await compileExample(original)
  const [x, , z] = original.camera[0].eye
  const sample = terrainProbe(terrain, x, z)
  const fields = ['오목도 ' + sample.shelter.toFixed(2), '유로 ' + sample.runoff.toFixed(2)]
  if (desert) fields.push('바람 차폐 ' + sample.windShadow.toFixed(2))
  const file = (suffix) => resolve(dir, id + suffix)
  const save = file('-edit.json')
  const start = async (page, size) => {
    await size(1392, 890)
    await page.waitForFunction((name) => document.title.endsWith(name), original.name)
    await page.locator('.loading').waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.querySelector('#surface>canvas').width === 1392)
  }
  const entry = await desktop(
    ['--gate', '--frame=0', '--world=' + id + '.json'],
    async ({ page, app, size, capture }) => {
      await start(page, size)
      const before = await capture(file('-before.png'))
      const button = (name) => page.getByRole('button', { name, exact: true })
      const slider = (name) => page.getByRole('slider', { name, exact: true })
      const number = (name) => page.getByRole('spinbutton', { name, exact: true })
      await page.keyboard.press('m')
      await page.waitForFunction(() => document.querySelector('.map-square')?.disabled === false)
      const map = page.locator('.terrain-map')
      assert.deepEqual(await map.locator('.map-material span').allTextContents(), fields)
      await map.getByRole('button', { name: '500 m', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('.map-square')?.disabled === false)
      assert.deepEqual(await map.locator('.map-material span').allTextContents(), fields)
      assert.ok(await map.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
      await page.screenshot({ path: file('-fields.png') })
      await page.keyboard.press('m')
      await map.waitFor({ state: 'hidden' })
      await button('속성 (I)').click()
      await button('환경').click()
      const amount = slider(desert ? '사구의 풍식과 퇴적' : '사면 풍화와 물길')
      assert.equal(+(await amount.inputValue()), original.terrain.weathering)
      target.terrain.weathering = 0.19
      await amount.fill(String(target.terrain.weathering))
      await button('속성 닫기').click()
      await page.waitForFunction(() => document.querySelector('#surface>canvas').width === 1392)
      const weathered = await capture(file('-weathering.png'))
      const uniform = measureRGB(before, weathered)
      assert.ok(uniform.mean > 0.02, JSON.stringify(uniform))
      await button('속성 (I)').click()
      await button('생성').click()
      await app.evaluate(({ dialog }, file) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
      }, save)
      if (desert) {
        const source = target.terrain.elevation.dunes
        assert.equal(+(await number('모래 이동 방향').inputValue()), source.heading)
        assert.equal(+(await number('마른 하상 높이').inputValue()), source.playaLevel)
        const wavelength = number('사구 파장')
        assert.equal(+(await wavelength.inputValue()), source.wavelength)
        source.wavelength = 76
        await wavelength.fill(String(source.wavelength))
        await wavelength.press('Enter')
      } else {
        await page.getByLabel('생성기 선택').selectOption('clinker')
        const bias = slider('너덜 퇴적 편향')
        const field = target.rocks.find((r) => r.id === 'clinker')
        assert.equal(+(await bias.inputValue()), field.talusBias)
        assert.equal(
          +(await number('사면 침식골 깊이').inputValue()),
          target.terrain.elevation.gullyDepth,
        )
        field.talusBias = 0.95
        await bias.fill(String(field.talusBias))
      }
      // Save immediately. The host must flush even the pending 180 ms rebuild.
      await page.locator('#surface>canvas').focus()
      await page.keyboard.press(shortcut + 's')
      await page.getByText('월드 저장 완료').waitFor()
      assert.deepEqual(parseWorld(await readFile(save, 'utf8')), target)
      await page.screenshot({ path: file('-inspector.png') })
      await button('속성 닫기').click()
      await page.waitForFunction(() => document.querySelector('#surface>canvas').width === 1392)
      const edited = await capture(file('-edited.png'))
      const generation = measureRGB(weathered, edited)
      assert.ok(generation.max > 8, JSON.stringify(generation))
      return { uniform, generation, fields }
    },
  )
  entry.reload = await desktop(
    ['--gate', '--open=' + save, '--frame=0'],
    async ({ page, size, capture }) => {
      await start(page, size)
      return compare(await readFile(file('-edited.png')), await capture(file('-replay.png')))
    },
  )
  console.log(id, entry)
  results[id] = entry
}
await writeFile(resolve(dir, 'results.json'), JSON.stringify(results, null, 2) + '\n')
