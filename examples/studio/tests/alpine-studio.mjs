import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseWorld } from 'everlight-engine/core'
import { desktop, shortcut } from '../../../tests/desktop.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'
import { sites } from './alpine-cases.mjs'

const out = resolve(process.env.OUT ?? 'artifacts/alpine-studio')
await mkdir(out, { recursive: true })
const results = {}
for (const [j, id] of sites.entries()) {
  const original = parseWorld(await readFile('examples/studio/worlds/' + id + '.json', 'utf8'))
  const desired = structuredClone(original)
  const file = (s) => resolve(out, id + '-' + s)
  const save = file('edit.json')
  const start = ['--gate', '--bookmark=' + (j ? 'riverside' : 'cushion')]
  async function ready(page, size) {
    await size(1440, 916)
    await page.waitForFunction((name) => document.title.endsWith(name), original.name)
    await page.locator('.loading').waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.querySelector('#surface>canvas').width === 1440)
  }
  const changes = await desktop(
    [...start, '--world=' + id + '.json'],
    async ({ app, page, size, capture }) => {
      await ready(page, size)
      const canvas = page.locator('#surface>canvas')
      const initial = await capture(file('initial.png'))
      const role = (type, name) => page.getByRole(type, { name, exact: true })
      const button = (name) => role('button', name)
      const slider = (name) => role('slider', name)
      const toggle = (name) => role('checkbox', name)
      async function settle() {
        await page.locator('.loading').waitFor({ state: 'hidden' })
        assert.equal(await page.getByRole('alert').count(), 0)
      }
      async function edit(name, value, original) {
        if (original !== undefined) assert.equal(+(await slider(name).inputValue()), original, name)
        await slider(name).fill(String(value))
        await settle()
        assert.equal(+(await slider(name).inputValue()), value, name)
      }
      async function inspect() {
        await button('속성 (I)').click()
        await button('환경').click()
      }
      async function close() {
        await button('속성 닫기').click()
        await page.waitForFunction(() => document.querySelector('#surface>canvas').width === 1440)
      }
      await inspect()
      const t = desired.terrain,
        a = t.elevation.alpine
      await edit('풀과 이끼 피복', 0, t.cover)
      await close()
      const bare = await capture(file('bare.png'))
      const mineral = measureRGB(initial, bare)
      assert.ok(mineral.mean > 1)
      await inspect()
      await edit('풀과 이끼 피복', t.cover, 0)
      await close()
      const restored = compare(initial, await capture(file('restored.png')))
      await inspect()
      await edit('이끼층 두께', 0.223, a.turfDepth)
      a.turfDepth = 0.223
      await edit('초지 잎 높이', 0.147, a.grassHeight)
      a.grassHeight = 0.147
      await edit('젖음', 0.74, t.wetness)
      t.wetness = 0.74
      const snow = role('spinbutton', '설선')
      assert.equal(+(await snow.inputValue()), t.snowLine)
      t.snowLine -= 43
      await snow.fill(String(t.snowLine))
      await snow.press('Enter')
      await settle()
      await page.getByText('렌더 패스', { exact: true }).click()
      const controls = [
        '이끼 · 입체 표면',
        '이끼 · 끝순과 섬유층',
        '이끼 · 표면 교차 추적',
        '이끼 · 접사 미세 지형',
        '초지 · 잎의 근접 곡률',
        '초지 · 중원경의 입체 풀포기',
        '초지 · 반복 무늬 분산',
        '초지 · 최근 지나온 타일 보관',
        '초지 · 개별 잎',
        '초지 · 중거리 군락',
        '초지 · 원거리 윤곽',
        '초지 · 지면 피복',
      ]
      for (const label of controls) assert.ok(await toggle(label).isChecked(), label)
      const label = j ? '수면 · 반사 해상도에 맞춘 하늘' : '이끼 · 표면 교차 추적'
      await toggle(label).click()
      desired.render.passes[j ? 'mirrorSkyFit' : 'turfTrace'] = false
      await page.waitForFunction(
        (name) => document.querySelector('[aria-label="' + name + '"]')?.checked === false,
        label,
      )
      await settle()
      assert.equal(await toggle('이끼 · 접사 미세 지형').isEnabled(), Boolean(j))
      await page.screenshot({ path: file('controls.png') })
      await app.evaluate(({ dialog }, file) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
      }, save)
      await canvas.focus()
      await page.keyboard.press(shortcut + 's')
      await page.getByText('월드 저장 완료').waitFor()
      assert.deepEqual(parseWorld(await readFile(save, 'utf8')), desired)
      await close()
      const adjusted = measureRGB(initial, await capture(file('edited.png')))
      assert.ok(adjusted.mean > 0.1)
      return { mineral, restored, adjusted }
    },
  )
  changes.reload = await desktop([...start, '--open=' + save], async ({ page, size, capture }) => {
    await ready(page, size)
    return compare(await readFile(file('edited.png')), await capture(file('replay.png')))
  })
  console.log('Studio', id, changes)
  results[id] = changes
  await writeFile(resolve(out, 'results.json'), JSON.stringify(results, null, 2) + '\n')
}
