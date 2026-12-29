import assert from 'node:assert/strict'
import { join } from 'node:path'
import { run, settle } from './launch.mjs'
import { withGpuLock } from '../../rendering/tools/gpu-guard.ts'
import { PNG } from 'pngjs'
await withGpuLock(() =>
  run(async ({ open, dir, save }) => {
    const p = await open(1360, 820, '&project=open')
    await p.getByRole('link', { name: '비의 공방 · 재질 산책' }).click()
    p.setDefaultTimeout(15000)
    p.on('console', (m) => {
      if (m.type() === 'error') console.error(m.text().slice(0, 1200))
    })
    const page = p.locator('.courtyard')
    const canvas = page.locator('canvas')
    const shot = async (name) => {
      await settle(p)
      return await p.screenshot({ path: join(dir, name + '.png') })
    }
    const key = (k) => p.keyboard.press(k)
    await p.locator('.courtyard[data-ready="true"]').waitFor({ timeout: 45000 })
    const api = await canvas.evaluate((el) => {
      const gl = el.getContext('webgl2'),
        ext = gl.getExtension('WEBGL_debug_renderer_info')
      return {
        renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        version: gl.getParameter(gl.VERSION),
      }
    })
    console.log(JSON.stringify(api))
    await shot('controls')
    await key('h')
    const dry = await shot('dry')
    await key('r')
    await p.waitForFunction(() => document.querySelector('.courtyard canvas')?.dataset.wet === '1')
    const wet = await shot('rain')
    await p.keyboard.down('q')
    const held = await shot('comparison')
    await p.keyboard.up('q')
    await key('l')
    await p.waitForFunction(
      () => JSON.parse(document.querySelector('.courtyard canvas').dataset.pose)[3] === 1,
    )
    await shot('night')
    const change = (a, b) => {
      const left = PNG.sync.read(a),
        right = PNG.sync.read(b)
      let total = 0
      for (let i = 0; i < left.data.length; i++) total += Math.abs(left.data[i] - right.data[i])
      return total / (left.width * left.height * 3)
    }
    const rainDiff = change(dry, wet)
    console.log('rainDiff', rainDiff)
    assert.ok(rainDiff > 3)
    assert.ok(change(dry, held) < 0.1)
    await key('l')
    await key('r')
    await p.waitForFunction(() => document.querySelector('.courtyard canvas')?.dataset.wet === '0')
    const reset = await shot('dry-again')
    assert.ok(change(dry, reset) < 0.1)
    for (const mode of ['albedo', 'normal', 'roughness']) {
      await key('c')
      assert.ok(change(dry, await shot(mode)) > 3)
    }
    await key('c')
    assert.ok(change(dry, await shot('lit-again')) < 0.1)
    await key('Escape')
    await p.locator('.courtyard:not(.wide)[data-ready="true"]').waitFor()
    await key('f')
    await p.locator('.courtyard.wide[data-ready="true"]').waitFor()
    await key('h')
    for (const [place, part] of [
      ['문고리', 'handle'],
      ['랜턴', 'lampFoot'],
    ]) {
      await key('h')
      await page.locator('.cw-place').click()
      await page.locator('.cw-menu').getByRole('button', { name: place, exact: true }).click()
      await p.locator(`.courtyard[data-part="${part}"]`).waitFor()
      await key('h')
      const coated = await shot(part)
      await key('v')
      assert.ok(change(coated, await shot(part + '-base')) > 0.25)
      await key('v')
      assert.ok(change(coated, await shot(part + '-again')) < 0.1)
      await key('b')
      const controls = page.getByRole('region', { name: '부품별 흔적' })
      await controls.getByRole('button', { name: '흔적 추가' }).click()
      await controls.getByLabel('흔적 3 재질').selectOption('oxide')
      await controls.getByLabel('흔적 3 위치').selectOption({ label: '전체' })
      await controls.getByRole('slider').last().press('End')
      await controls.getByRole('button', { name: '흔적 조절 닫기' }).click()
      await key('h')
      assert.ok(change(coated, await shot(part + '-only')) > 0.02)
      await key('b')
      await controls.getByTitle('이 부품 원복').click()
      await controls.getByRole('button', { name: '흔적 조절 닫기' }).click()
      await key('h')
      assert.ok(change(coated, await shot(part + '-reset')) < 0.1)
    }
    await key('1')
    await p.locator('.courtyard[data-part="gatePanel"]').waitFor()
    const pose = async () => JSON.parse(await canvas.getAttribute('data-pose'))[0]
    const before = await pose()
    await p.keyboard.down('w')
    await p.waitForFunction(
      (z) => JSON.parse(document.querySelector('.courtyard canvas').dataset.pose)[0].z < z - 0.4,
      before.z,
    )
    await p.keyboard.up('w')
    const moved = await pose()
    await p.mouse.move(651, 324)
    await p.mouse.down()
    await p.mouse.move(754, 282, { steps: 3 })
    await p.mouse.up()
    await settle(p)
    const turned = await pose()
    assert.ok(turned.yaw > moved.yaw + 0.4)
    await key('2')
    const brick = await shot('brick')
    await key('3')
    await shot('oak')
    for (const [keyName, id] of [
      ['7', 'soil'],
      ['8', 'clay'],
      ['9', 'bark'],
      ['0', 'leaf'],
    ]) {
      await key(keyName)
      await p.locator('.courtyard[data-surface="' + id + '"]').waitFor()
      const lit = await shot(id)
      await key('c')
      assert.ok(change(lit, await shot(id + '-albedo')) > 1)
      for (let k = 0; k < 3; k++) await key('c')
      assert.ok(change(lit, await shot(id + '-lit-again')) < 0.1)
    }
    await key('4')
    await shot('steel')
    await key('h')
    await key('2')
    await page.locator('.cw-open').filter({ hasText: '적벽돌' }).waitFor()
    await key('e')
    await p.locator('[data-node="blocks"].active').waitFor()
    await shot('graph')
    const field = p.locator('[data-material="inspector"]').getByLabel('widthM', { exact: true })
    assert.equal(await field.inputValue(), '0.27')
    await field.fill('0.405')
    await field.press('Enter')
    await p.getByRole('tab', { name: '비의 공방', exact: true }).click()
    const start = Date.now()
    await p.locator('.courtyard[data-ready="true"]').waitFor({ timeout: 45000 })
    await p.locator('.courtyard[data-refining="true"]').waitFor({ timeout: 60000 })
    const previewMs = Date.now() - start
    console.log('previewMs', previewMs)
    await key('h')
    await shot('preview')
    const restore = p.locator('button[title="원본 재질 모두 복원"]')
    await p.locator('.courtyard[data-refining="false"]').waitFor({ timeout: 260000 })
    await restore.waitFor({ state: 'attached' })
    const fullMs = Date.now() - start
    const rebuilt = await shot('wide')
    const editDiff = change(brick, rebuilt)
    console.log('editDiff', editDiff, 'fullMs', fullMs)
    assert.ok(editDiff > 1)
    await key('h')
    await restore.click()
    await restore.waitFor({ state: 'detached' })
    await key('h')
    const original = await shot('restored')
    const undoDiff = change(brick, original)
    assert.ok(undoDiff < 0.1)
    await key('h')
    await key('Escape')
    await p.locator('.courtyard:not(.wide)[data-ready="true"]').waitFor()
    await key('f')
    await p.locator('.courtyard.wide[data-ready="true"]').waitFor()
    await save('checks', {
      api,
      rainDiff,
      resetDiff: change(dry, reset),
      compareDiff: change(dry, held),
      before,
      moved,
      turned,
      previewMs,
      fullMs,
      editDiff,
      undoDiff,
    })
  }),
)
