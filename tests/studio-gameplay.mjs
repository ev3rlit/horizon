import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// Exercise the exact two documents a developer can copy out of the guide.
// The CLI runs its own process. Compare every root and cause against Studio.
export async function gameplayCases(inspect) {
  const guide = await readFile('docs/guides/gameplay/gameplay.ko.md', 'utf8')
  const [selection, source] = guide
    .split('```yaml\n')
    .slice(1)
    .map((s) => s.split('```')[0])
  const scenario = '# 🏹 사격 훈련\n' + source
  const cases = []
  for (const [before, after, code, token] of [
    ['actor: Ranger', 'actor: Lost', 'composition.invalid', 'Lost'],
    ['cooldown: 250ms', 'cooldown: 1ns', 'ability.duration', '1ns'],
    ['cost: 3', 'cost: 8', 'ability.resource', '8'],
    ['at: 250ms', 'at: 249ms', 'ability.cooldown', '250ms'],
  ]) {
    const text = scenario.replace(before, after)
    const failure = await inspect(selection, text, 1, 'range', '500ms')
    const error = failure.locations.find((item) => item.code === code)
    assert.ok(error, JSON.stringify(failure))
    assert.equal(text.slice(error.start.offset, error.end.offset), token)
    const expected =
      code === 'ability.resource'
        ? { available: 7, required: 8 }
        : code === 'ability.cooldown'
          ? { readyAt: 250000, remainingTicks: 1000 }
          : undefined
    assert.deepEqual(error.details, expected)
    cases.push({ text, failure })
  }
  const passed = await inspect(selection, scenario, 0, 'range', '500ms')
  assert.deepEqual(
    passed.outputs.map((o) => o.value),
    [4, 250000, 0, 500000],
  )
  return { selection, scenario, cases }
}

export async function checkGameplay({
  page,
  panel,
  editor,
  time,
  output,
  mainFile,
  mainTab,
  selectionTab,
  show,
  start,
  report,
  assertSource,
  files,
}) {
  await time.fill('0.5')
  await mainFile.setInputFiles(join(output, 'range.scenario.yaml'))
  await show(files.scenario)
  await panel.getByLabel('플러그인 선택 파일').setInputFiles(join(output, 'range.plugins.yaml'))
  await show(files.selection)
  const checks = []
  for (const { text, failure } of files.cases) {
    await mainTab.click()
    await editor.fill(text)
    await selectionTab.click()
    await start.click()
    const ranges = await assertSource(failure, text)
    await show(text)
    assert.equal(await mainTab.getAttribute('aria-pressed'), 'true')
    const codes = failure.locations.map((entry) => entry.code)
    const details = failure.locations.flatMap((entry) => Object.entries(entry.details ?? {}))
    const visible = await panel
      .locator('[data-error-detail]')
      .evaluateAll((rows) =>
        rows.map((el) => [el.dataset.errorDetail, Number(el.querySelector('strong').textContent)]),
      )
    assert.deepEqual(visible, details)
    assert.equal(
      await panel.locator('.source-report').evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
      true,
    )
    checks.push({ codes, ranges, details: visible })
    if (codes.includes('ability.resource'))
      await page.screenshot({ path: join(output, 'range-cost.png') })
  }
  await editor.fill(files.scenario)
  await start.click()
  await report.filter({ hasText: '검사 통과' }).waitFor()
  assert.deepEqual(await panel.locator('[data-plugin]').allTextContents(), ['gameplay.abilities@1'])
  assert.match(await panel.innerText(), /출력\s*4/)
  assert.equal(await panel.locator('[data-error-detail]').count(), 0)
  await page.screenshot({ path: join(output, 'range.png') })
  await panel.getByRole('button', { name: '플러그인 연결 해제' }).click()
  await show(files.scenario)
  assert.equal(await panel.locator('[data-plugin]').count(), 0)
  return checks
}
