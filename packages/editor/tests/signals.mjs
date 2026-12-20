import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { run, ready, stats, settle, root } from './launch.mjs'
import { click, button, tool, loaded, shot } from './actions.mjs'
const original = await readFile(join(root, 'packages/cli/examples/gravity.signals.yaml'), 'utf8')
const custom = original.replace('initial: 0.5', 'initial: 0.25')
await run(async ({ open, dir, save }) => {
  const page = await open(1360, 880)
  await ready(page)
  await click(page, '도구 추가')
  await click(page, '새 탭에서 열기')
  await click(page, '신호 연결 추가')
  const panel = tool(page, 'signals-1')
  const area = panel.getByLabel('신호 YAML', { exact: true })
  const selection = () =>
    area.evaluate((el) => ({
      offset: el.selectionStart,
      value: el.value.slice(el.selectionStart, el.selectionEnd),
    }))
  await area.fill(custom.replace(/^ *- \{ kind: remap.*$/m, ''))
  await panel.locator('.diagnostic').waitFor()
  assert.ok(
    await button(panel, '생산자 Audio.level').isVisible(),
    'diagnostics keep the producer and consumer accessible',
  )
  await click(panel, '생산자 Audio.level')
  const ref = await selection()
  assert.equal(ref.value, 'level')
  await click(panel, '소비자 Body.gravity')
  assert.equal((await selection()).value, 'gravity')
  await click(panel, 'Body.gravity 연결 과정')
  await click(panel, 'Audio.level 정의')
  const definition = await selection()
  assert.equal(definition.value, 'level')
  assert.ok(definition.offset < ref.offset)
  await click(panel, 'Body.gravity 단위')
  assert.equal((await selection()).value, 'm/s2')
  await click(panel, 'Audio.level 단위')
  assert.equal((await selection()).value, 'normalized')
  assert.equal((await stats(page)).revision, 0)
  assert.ok(await button(panel, '게임에 연결').isDisabled())
  await shot(page, dir, 'diagnosis')
  await click(panel, '신호 취소')
  await panel
    .locator('input[type=file]')
    .setInputFiles({ name: 'edited.signals.yaml', mimeType: 'text/yaml', buffer: Buffer.from(custom) })
  await page.waitForFunction(() => document.querySelector('textarea')?.value.includes('initial: 0.25'))
  const [file] = await Promise.all([page.waitForEvent('download'), click(panel, '신호 파일 저장')])
  await file.saveAs(join(dir, 'edited.signals.yaml'))
  assert.equal(await readFile(join(dir, 'edited.signals.yaml'), 'utf8'), custom)
  assert.equal((await stats(page)).revision, 0)
  await click(panel, '게임에 연결')
  await loaded(page, 1)
  await click(panel, '1초에서 확인')
  await panel.getByText('6.5 m/s2', { exact: true }).waitFor()
  await shot(page, dir, 'connected')
  await click(page, '게임 실행 취소')
  await loaded(page, 2)
  await click(panel, '게임에 연결')
  await loaded(page, 3)
  await click(panel, '1초에서 확인')
  await panel.getByText('6.5 m/s2', { exact: true }).waitFor()
  await area.fill(original)
  await settle(page)
  await panel.getByText(/같은 ID/).waitFor()
  assert.ok(await button(panel, '게임에 연결').isDisabled())
  assert.equal(await panel.getByText('6.5 m/s2', { exact: true }).count(), 0)
  await shot(page, dir, 'collision')
  await save('report', { definition, ref, after: await stats(page) })
  console.log(
    'PASS rejected links still navigable, YAML save/reload, exact installed state, reconnect',
    dir,
  )
})
