import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  game,
  ref,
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
import { trials, trial } from '../../../src/engine/trials/index.ts'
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
  const fixture = async (name) => readFile(join(root, 'packages/cli/examples', name), 'utf8')
  const ferry = parse(await fixture('ferry.game.yaml'))
  const inputs = JSON.parse(await fixture('ferry.replay.json'))
  const survey = trials(
    ferry,
    ref('Counter', 'stock'),
    trial('closed', { through: 0.25, inputs }),
    trial('crossing', { through: 1, inputs }),
  )
  const cells = parse(await fixture('coast.streaming.yaml'))
  cells.chunks[1].source = scenario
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
    ['survey.json', JSON.stringify(survey, null, 2), ['preview', 'source', '--at', '1s'], 3],
    ['cells.yaml', stringify(cells), ['preview', 'source', '--at', '1s'], 3],
  ]
  await button('선언 검사').click()
  const panel = page.getByRole('dialog', { name: '선언 검사' })
  const editor = panel.getByRole('textbox', { name: '선언 원문' })
  const field = panel.getByLabel('검사할 선언 파일', { exact: true })
  const selection = panel.getByLabel('플러그인 선택 파일', { exact: true })
  const rows = panel.locator('[data-diagnostic]')
  await panel.getByRole('spinbutton', { name: '검사 시각 (초)' }).fill('1')
  const checked = []
  const normalized = (text) => text.replace(/\r\n/g, '\n')
  async function open(control, name, text) {
    const path = join(dir, name)
    await writeFile(path, text)
    await control.setInputFiles(path)
    await page.waitForFunction(
      (value) => document.querySelector('dialog textarea')?.value === value,
      normalized(text),
    )
  }
  async function compare(result, text, linked = false) {
    await button('검사 실행').click()
    await rows.first().waitFor()
    assert.equal(await rows.count(), result.locations.length)
    for (const [i, { code, start, end, match, file }] of result.locations.entries()) {
      const row = rows.nth(i)
      const label = await row.innerText()
      assert.ok(label.includes(code), label)
      if (linked) assert.ok(label.includes(file), label)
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
  }
  for (const [name, text, args, count] of cases) {
    await open(field, name, text)
    const result = cli([...args, '--project', dir, '-f', name], 1)
    assert.equal(result.locations?.length, count, name)
    await compare(result, text)
    assert.equal(await readFile(join(dir, name), 'utf8'), text)
  }
  await page.screenshot({ path: join(dir, 'selected.png') })
  // Exhaust the validator's detail budget. Check the visible count as well
  // as the spans Studio actually selects, including the final retained item.
  const many = JSON.stringify(
    {
      version: 1,
      systems: [],
      entities: [0, 1, 2].map((i) => ({
        kind: 'entity',
        id: 'Post' + i,
        rules: [],
        components: Array.from({ length: i === 2 ? 3 : 120 }, (_, n) => 120 * i + n),
      })),
    },
    null,
    2,
  )
  const name = 'large.json'
  await open(field, name, many)
  const large = cli(['diagnose', 'source', '--project', dir, '-f', name]).value
  assert.deepEqual(large.locationSummary, { total: 243, omitted: 43, causes: 0 })
  await compare({ locations: large.diagnostics }, many)
  assert.equal(checked.at(-1).selection, '199')
  assert.equal(await panel.locator('[data-omitted]').getAttribute('data-omitted'), '43')
  await page.screenshot({ path: join(dir, 'limits.png') })
  // Follow the scheduled game ticks in the real inspector. The local
  // playhead was paused and its position differs from the simulation time.
  const arrival = 'arrival.playhead.yaml'
  const arrivalText = await fixture(arrival)
  await open(field, arrival, arrivalText)
  const clock = panel.getByRole('spinbutton', { name: '검사 시각 (초)' })
  await clock.fill('0.875')
  await button('검사 실행').click()
  const delivered = panel.locator('[data-marker-event]')
  const readings = []
  for (const at of [0.875, 1, 1.25]) {
    const frame = cli(['preview', 'source', '--project', dir, '-f', arrival, '--at', String(at)]).value
    const { position, recent, nextMarker } = frame.playhead.state
    const scheduled = nextMarker && button('예약 시각 ' + nextMarker.tick / 1e6 + '초 검사')
    if (scheduled) await scheduled.waitFor()
    if (recent.length) await delivered.nth(recent.length - 1).waitFor()
    assert.equal(await clock.inputValue(), String(at))
    for (const [label, expected] of [
      ['재생 위치', position / 1e6 + '초'],
      ['다음 위치', nextMarker ? nextMarker.position / 1e6 + '초' : '예약 없음'],
    ]) {
      const value = await panel
        .getByText(label, { exact: true })
        .evaluate((el) => el.nextElementSibling.textContent)
      assert.equal(value, expected)
    }
    assert.deepEqual(
      await delivered.allTextContents(),
      recent.map((o) => o.time + '초' + o.name + o.value),
    )
    readings.push({ at, position, recent, nextMarker })
    if (scheduled) await scheduled.click()
  }
  assert.equal(await panel.getByRole('button', { name: /예약 시각/ }).count(), 0)
  assert.equal(await readFile(join(dir, arrival), 'utf8'), arrivalText)
  await writeFile(join(dir, 'arrivals.json'), JSON.stringify(readings, null, 2) + '\n')
  await page.screenshot({ path: join(dir, 'arrivals.png') })
  const file = 'orchard.scenario.yaml',
    plugins = 'orchard.plugins.yaml'
  const main = await readFile(join(root, 'works', file), 'utf8')
  const pins = await readFile(join(root, 'works', plugins), 'utf8')
  const args = ['preview', 'source', '--project', dir, '-f', file, '--at', '3s']
  const selected = [...args, '--plugins', plugins]
  await open(field, file, main)
  await open(selection, plugins, pins)
  await panel.getByRole('spinbutton', { name: '검사 시각 (초)' }).fill('3')
  const { value } = cli(selected)
  await button('검사 실행').click()
  const packages = panel.locator('[data-plugin]')
  await packages.first().waitFor()
  assert.deepEqual(
    await packages.allTextContents(),
    value.plugins.packages.map((p) => p.id + '@' + p.version),
  )
  for (const [label, key] of [
    ['엔티티', 'entities'],
    ['규칙', 'rules'],
    ['출력', 'outputs'],
    ['복구한 오류', 'recovered'],
  ]) {
    const next = await panel
      .getByText(label, { exact: true })
      .evaluate((el) => el.nextElementSibling.textContent)
    assert.equal(next, String(value[key]))
  }
  assert.equal(value.outputs, 2)
  await page.screenshot({ path: join(dir, 'orchard.png') })
  const unavailable = pins.replace('orchard, version: 1', 'orchard, version: 2')
  await open(selection, plugins, unavailable)
  await button('게임 원문').click()
  const badSelection = cli(selected, 1)
  assert.equal(badSelection.error.code, 'plugin.version')
  await compare(badSelection, unavailable, true)
  const over = main.replace('trees: 2', 'trees: 20')
  await open(field, file, over)
  await open(selection, plugins, pins)
  const badSource = cli(selected, 1)
  assert.equal(badSource.error.cause.code, 'grove.capacity')
  await compare(badSource, over, true)
  await page.screenshot({ path: join(dir, 'orchard-error.png') })
  await open(field, file, main)
  await button('플러그인 연결 해제').click()
  await compare(cli(args, 1), main)
  assert.equal(await packages.count(), 0)
  assert.equal(await readFile(join(dir, file), 'utf8'), main)
  assert.equal(await readFile(join(dir, plugins), 'utf8'), pins)
  await button('검사 닫기').click()
  return checked
}
