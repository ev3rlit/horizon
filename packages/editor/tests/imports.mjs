import assert from 'node:assert/strict'
import { run, ready, stats, root, settle } from './launch.mjs'
import { add, button, click, download, field, loaded, shot, tool, reveal } from './actions.mjs'
import { join } from 'node:path'
import solace from '../../../examples/studio/worlds/02-solace.json' with { type: 'json' }
const send = async (page, data) =>
  page.locator('input[aria-label="패키지 파일"]').setInputFiles({
    name: 'import.editor.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  })
await run(async ({ open, dir, save }) => {
  const page = await open()
  await ready(page)
  await add(page, '에셋 · 재질')
  const data = await download(page, dir, button(page, '배치 저장'), 'boreal.editor.json')
  await click(page, '프로젝트 메뉴')
  assert.ok(await page.getByRole('link', { name: '다른 월드 열기' }).isVisible())
  const fresh = await open(1440, 900, '&project=open')
  const file = fresh.locator('input[aria-label="프로젝트 월드 파일"]')
  await file.setInputFiles({
    name: 'invalid.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"name":"Bad"}'),
  })
  await fresh.getByRole('alert').waitFor()
  await file.setInputFiles(join(root, 'examples/studio/worlds/02-solace.json'))
  await ready(fresh)
  assert.equal((await stats(fresh)).workspace.documents.world, 'worlds/02-solace.json')
  await shot(fresh, dir, 'solace-original')
  await click(fresh, '프로젝트 메뉴')
  await click(fresh, '패키지 가져오기')
  const broken = structuredClone(data)
  broken.notes.tools[0].kind = 'missing-editor'
  await send(fresh, broken)
  await fresh.getByText(/package.extension/).waitFor()
  assert.equal((await stats(fresh)).layoutRevision, 0)
  await send(fresh, data)
  await fresh.getByText(/view, pinned, following/).waitFor()
  await fresh.getByLabel('도구 접두어').fill('')
  await fresh.getByText(/package.collision/).waitFor()
  await fresh.getByLabel('도구 접두어').fill('foreign')
  await fresh.getByText(/package.pin/).waitFor()
  assert.ok(await button(fresh, '패키지 적용').isDisabled())
  await fresh.getByLabel('east-guard 고정 대상').selectOption('inner')
  await shot(fresh, dir, 'map')
  await click(fresh, '패키지 적용')
  await fresh.waitForFunction(() => window.editorMetrics().workspace.objects.length === 7)
  await reveal(fresh, 'foreign-pinned')
  const merged = await stats(fresh)
  assert.equal(merged.targets.pinned, 'high-keep')
  assert.equal(merged.targets['foreign-pinned'], 'inner')
  assert.equal(merged.revision, 0)
  assert.equal(merged.installations, 1)
  await shot(fresh, dir, 'mapped')
  const slot = tool(fresh, 'foreign-pinned')
  const number = slot.getByRole('spinbutton').first()
  const label = await number.getAttribute('aria-label')
  const previous = Number(await number.inputValue())
  await number.fill(String(previous + 1))
  await number.press('Enter')
  await loaded(fresh, 1)
  const result = await download(fresh, dir, button(fresh, '월드 저장'), 'solace.world.json')
  const expected = structuredClone(solace)
  const feature = expected.architecture.features.find((t) => t.id === 'inner')
  const property = { 높이: 'height', 반지름: 'radius', '주탑 높이': 'pylon' }[label]
  assert.ok(property)
  feature[property]++
  assert.deepEqual(expected, result)
  const manifest = await download(fresh, dir, button(fresh, '배치 저장'), 'combined.editor.json')
  assert.equal(manifest.workspace.documents.world, 'worlds/02-solace.json')
  assert.equal(manifest.notes.tools[0].kind, 'assets')
  await click(fresh, '배치 실행 취소')
  await settle(fresh)
  assert.equal((await stats(fresh)).workspace.objects.length, 3)
  assert.equal((await stats(fresh)).revision, 1)
  const world = await download(fresh, dir, button(fresh, '월드 저장'), 'retained.world.json')
  assert.deepEqual(world, result)
  await click(fresh, '배치 다시 실행')
  await settle(fresh)
  assert.deepEqual((await stats(fresh)).workspace, merged.workspace)
  await save('report', { merged, after: await stats(fresh) })
  console.log('PASS other project, collision, extension, pin, undo and restoration', dir)
})
