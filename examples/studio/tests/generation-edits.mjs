// A user can be typing in the next field when the 180 ms debounce expires.
// Exercise an edit held open across a rebuild and a save requested from it.
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { desktop, shortcut } from '../../../tests/desktop.mjs'

process.env.EVERLIGHT_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json', 'utf8')).binary
const root = resolve(process.env.OUT ?? 'artifacts/generation-edits')
await mkdir(root, { recursive: true })
const source = JSON.parse(await readFile('examples/studio/worlds/02-solace.json', 'utf8'))
source.name = '연속 편집'
source.render.terrainCells = 224
source.render.resolution = 0.5
source.seed = 1071
const file = join(root, '시작.json')
await writeFile(file, JSON.stringify(source))
const saved = join(root, '결과.json')
await rm(saved, { force: true })
const report = await desktop(['--open=' + file, '--gate'], async ({ page, app, size }) => {
  await size(1200, 740)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const field = (name) => page.getByRole('spinbutton', { name, exact: true })
  await page.waitForFunction(
    () => document.title.endsWith('연속 편집') || document.querySelector('[role=alert]'),
  )
  assert.equal(await page.getByRole('alert').count(), 0)
  await page.locator('.loading').waitFor({ state: 'hidden' })
  await button('속성 (I)').click()
  await button('생성').click()
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
  }, saved)
  const log = () => page.evaluate(() => window.editLog)
  await page.evaluate(() => {
    window.editLog = []
    const input = (name) => document.querySelector('input[aria-label="' + name + '"]')
    const add = (event) =>
      window.editLog.push({
        event,
        field: document.activeElement?.getAttribute('aria-label'),
        inert: document.querySelector('aside').inert,
        value: input('지형 분할')?.value,
        seed: input('시드')?.value,
      })
    const watcher = new MutationObserver((entries) => {
      for (const item of entries) {
        for (const node of item.addedNodes) if (node.classList?.contains('loading')) add('loading')
        for (const node of item.removedNodes) if (node.classList?.contains('loading')) add('ready')
      }
    })
    watcher.observe(document.body, { subtree: true, childList: true })
    document.addEventListener('focusin', () => add('focus'))
    document.addEventListener('focusout', () => add('blur'))
  })
  const begin = async (seed, cells) => {
    await field('시드').fill(String(seed))
    // Synchronous focus change and insertion keep the input inside the
    // debounce interval regardless of transport and rendering speed.
    await page.evaluate((value) => {
      const cells = document.querySelector('input[aria-label="지형 분할"]')
      cells.focus()
      cells.select()
      if (!document.execCommand('insertText', false, String(value))) throw Error('입력 실패')
    }, cells)
  }
  const ready = async (n) =>
    page.waitForFunction((n) => window.editLog.filter((s) => s.event === 'ready').length >= n, n)
  await begin(1087, 192)
  await ready(1)
  const initial = await log()
  await writeFile(join(root, 'focus.json'), JSON.stringify(initial, null, 2) + '\n')
  assert.equal(initial.find((e) => e.event === 'loading')?.value, '192')
  assert.equal(
    await field('지형 분할').evaluate((e) => document.activeElement === e),
    true,
    '분할 입력 중 포커스가 사라졌습니다.',
  )
  assert.equal(await field('지형 분할').inputValue(), '192')
  await page.keyboard.press('Enter')
  await ready(2)
  assert.equal(await field('시드').inputValue(), '1087')
  assert.equal(await field('지형 분할').inputValue(), '192')
  // Commit and save the next field precisely while the first edit is
  // preparing. A MutationObserver fires even on a very fast workstation.
  await page.evaluate((isMac) => {
    const watch = new MutationObserver(() => {
      if (!document.querySelector('.loading')) return
      watch.disconnect()
      const active = document.activeElement
      active.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyS',
          key: 's',
          ctrlKey: !isMac,
          metaKey: isMac,
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    watch.observe(document.body, { childList: true, subtree: true })
  }, shortcut === 'Meta+')
  await begin(1099, 256)
  await page.getByText('월드 저장 완료').waitFor()
  // React may present two consecutive builds as a single loading interval.
  // Check the stored state and both independent history entries instead.
  await page.locator('.loading').waitFor({ state: 'hidden' })
  const doc = JSON.parse(await readFile(saved, 'utf8'))
  assert.deepEqual([doc.seed, doc.render.terrainCells], [1099, 256])
  assert.equal(await page.getByRole('alert').count(), 0)
  const applied = (value) =>
    page.waitForFunction(
      (value) =>
        !document.querySelector('.loading') &&
        document.querySelector('[aria-label="지형 분할"]')?.value === value,
      value,
    )
  await page.keyboard.press(shortcut + 'z')
  await applied('192')
  assert.equal(await field('지형 분할').inputValue(), '192')
  assert.equal(await field('시드').inputValue(), '1099')
  await page.keyboard.press(shortcut + 'Shift+z')
  await applied('256')
  assert.equal(await field('지형 분할').inputValue(), '256')
  assert.equal(await field('시드').inputValue(), '1099')
  return { seed: doc.seed, cells: doc.render.terrainCells, events: await log() }
})
await writeFile(join(root, 'results.json'), JSON.stringify(report, null, 2) + '\n')
console.log(
  'Verified edits across six builds, save during prepare and undo/redo',
  report.seed,
  report.cells,
)
