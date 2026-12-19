import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  game,
  compileGame,
  entity,
  component,
  when,
  at,
  seconds,
  reject,
  recover,
  onError,
  fail,
} from '../../../src/engine/composition/index.ts'
import { parse, stringify } from 'yaml'
import { compilePersistence, memoryStore, persistence } from '../../../src/engine/persistence/index.ts'
import { cli, root } from './process.ts'

/** Compare the actual text selected by Studio against this CLI's UTF-16 ranges.
 * The inspector and CLI read the same copies and never share a compiler instance. */
export async function sourceParity({ page, button }, dir, boreal) {
  const scenario = game(
    entity(
      'WeatherPost',
      component('gust', 3),
      when(
        at(seconds(1)),
        recover(reject('sensor.frozen'), onError('sensor.frozen', fail('heater.offline'))),
      ),
    ),
  )
  const twins =
    '# 팀 ⛰️\r\nversion: 1\r\ncompose:\r\n  - use: traveller\r\n    options: {id: Jun, heat: 40, pace: 5}\r\n  - use: traveller\r\n    options: {id: Jun, heat: 50, pace: 6}\r\n'
  const world = JSON.parse(boreal)
  world.architecture.features.find((item) => item.id === 'east-guard').height = -50
  const host = parse(await readFile(join(root, 'packages/cli/examples/lift.network.yaml'), 'utf8'))
  const contract = parse(await readFile(join(root, 'packages/cli/examples/lift.contract.yaml'), 'utf8'))
  host.fields[1].policies[0].peers.push('Bo')
  host.contracts = [contract]
  const plan = compileGame(scenario)
  const run = plan.create()
  const policy = compilePersistence(persistence('weather', 1), memoryStore())
  try {
    run.advanceTo(0.5)
    assert.ok((await policy.save('am', run)).ok)
  } finally {
    run.dispose()
  }
  const record = await policy.load('am')
  assert.ok(record.ok)
  const saved = record.value
  const cases = [
    [
      'checkpoint.json',
      JSON.stringify(saved.snapshot, null, 2),
      ['inspect', 'snapshot', '--at', '1s'],
      2,
    ],
    ['station.json', JSON.stringify(saved, null, 2), ['inspect', 'save', '--at', '1s'], 2],
    [
      'cursor.yaml',
      stringify({ ...saved, snapshot: { ...saved.snapshot, cursor: 77 } }),
      ['validate', 'save'],
      1,
    ],
    ['version.json', JSON.stringify({ ...saved, revision: 0 }, null, 2), ['inspect', 'save'], 1],
    ['lift.json', JSON.stringify(host, null, 2), ['validate', 'network'], 2],
    ['summit.json', JSON.stringify(scenario, null, 2), ['simulate', 'game', '--at', '1s'], 2],
    ['crew.yaml', twins, ['validate', 'game'], 1],
    ['broken.json', '\uFEFF{"version":1, "entities": [], "version":2}', ['compile', 'game'], 1],
    ['spires.json', JSON.stringify(world, null, 2), ['validate', 'world'], 1],
  ]
  await button('선언 검사').click()
  const panel = page.getByRole('dialog', { name: '선언 검사' })
  const editor = panel.getByRole('textbox', { name: '선언 원문' })
  const field = panel.locator('input[type=file]')
  const rows = panel.locator('[data-diagnostic]')
  await panel.getByRole('spinbutton', { name: '검사 시각 (초)' }).fill('1')
  const checked = []
  const normalized = (text) => text.replace(/\r\n/g, '\n')
  for (const [name, text, args, count] of cases) {
    const path = join(dir, name)
    await writeFile(path, text)
    const result = cli([...args, '--project', dir, '-f', name], 1)
    assert.equal(result.locations?.length, count, name)
    await field.setInputFiles(path)
    await page.waitForFunction(
      (value) => document.querySelector('dialog textarea')?.value === value,
      normalized(text),
    )
    await button('검사 실행').click()
    await rows.first().waitFor()
    assert.equal(await rows.count(), count)
    for (const [i, { code, start, end, match, file }] of result.locations.entries()) {
      const row = rows.nth(i)
      const label = await row.innerText()
      assert.ok(label.includes(code), label)
      assert.ok(label.includes(start.line + '행 ' + start.column + '열'), label)
      await row.click()
      const actual = await editor.evaluate((e) => ({
        start: e.selectionStart,
        end: e.selectionEnd,
        text: e.value.slice(e.selectionStart, e.selectionEnd),
      }))
      assert.deepEqual(actual, {
        start: normalized(text.slice(0, start.offset)).length,
        end: normalized(text.slice(0, end.offset)).length,
        text: normalized(text.slice(start.offset, end.offset)),
      })
      checked.push({ file, code, match, line: start.line, column: start.column, selection: actual.text })
    }
    assert.equal(await readFile(path, 'utf8'), text)
  }
  await page.screenshot({ path: join(dir, 'selected.png') })
  await button('검사 닫기').click()
  return checked
}
