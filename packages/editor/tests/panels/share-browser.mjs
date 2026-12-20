import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { run, ready, stats, settle } from '../launch.mjs'
import { button, click, download, inputFile, shot } from '../actions.mjs'
import { example, alternate } from './steps.mjs'
import { emptyBrowser, makeGame } from './composer-steps.mjs'
import {
  buildA,
  checkPair,
  exportA,
  importB,
  versions,
  folders,
  sheet,
  checkSource,
} from './exchange-steps.mjs'
async function roundtrip(open, page, dir, names) {
  const [asset] = await Promise.all([page.waitForEvent('download'), click(page, '월드 저장')])
  const path = join(dir, asset.suggestedFilename())
  await asset.saveAs(path)
  checkSource(JSON.parse(await readFile(path, 'utf8')), names)
  const desk = await download(page, dir, button(page, '배치 저장'), 'author.editor.json')
  await page.context().close()
  const next = await open(1570, 956, '&project=open')
  next.setDefaultTimeout(10000)
  await next.getByLabel('프로젝트 월드 파일').setInputFiles(path)
  await ready(next)
  const current = (await stats(next)).workspace.documents.world
  await inputFile(next, desk)
  if (current !== desk.workspace.documents.world) {
    const confirm = next.getByRole('dialog', { name: '월드 참조 확인' })
    await confirm.waitFor()
    await shot(next, dir, 'relink')
    await click(confirm, '패키지 적용')
  }
  await next.getByRole('tab', { name: sheet, exact: true }).click()
  await settle(next)
  const m = await stats(next)
  assert.deepEqual(m.notes, desk.notes)
  assert.equal(m.playback.subscriptions, 0)
  await shot(next, dir, 'restored')
  return next
}
await run(async ({ open, dir }) => {
  console.log('Evidence', dir)
  const { a, b } = await folders(dir)
  const initial = await emptyBrowser(open, 'Project A')
  await buildA(initial, a)
  const restored = await roundtrip(open, initial, a, example)
  await checkPair(restored, a, example, 'after-restore')
  await exportA(restored, a, async (trigger, path) => {
    const [file] = await Promise.all([restored.waitForEvent('download'), trigger.click()])
    await file.saveAs(path)
  })
  await restored.context().close()
  const next = await emptyBrowser(open, 'Project B')
  await makeGame(next, b, alternate)
  await importB(next, b, join(a, 'everlight.library.yaml'))
  await versions(await roundtrip(open, next, b, alternate), b)
  console.log(
    'PASS four separate browser profiles, gameplay, composition, save, YAML reuse, two versions',
    dir,
  )
})
