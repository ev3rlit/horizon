import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { run, ready, root, stats } from './launch.mjs'
import { click, button, tool, download, loaded, shot, reveal } from './actions.mjs'
import { field, fill, select } from './panels/steps.mjs'
import { openSheet } from './panels/canvas-steps.mjs'
import { cli } from '../../cli/tests/process.ts'
import { inspectSignals } from '../src/model/signals.ts'
import {
  compileGame,
  component,
  entity,
  game,
  rule,
  when,
  event,
  increment,
  seconds,
  cue,
  normalizeGame,
  ref,
} from '../../../src/engine/composition/index.ts'
import sky from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }

// Drive the shipped UI and a separate CLI process. Only files cross the boundary.
const source = await readFile(join(root, 'packages/cli/examples/gravity.signals.yaml'), 'utf8')
const json = JSON.stringify
await run(async ({ open, dir, save }) => {
  const call = (args, code = 0, input) => cli([...args, '--project', dir], code, input)
  const page = await open(1360, 880)
  await ready(page)
  await click(page, '도구 추가')
  await click(page, '새 탭에서 열기')
  await click(page, '신호 연결 추가')
  const panel = tool(page, 'signals-1')
  const area = field(panel, '신호 YAML')
  // Author two links from a declaration, then route the first one to the other input.
  const authored = source.replace('id: Link', 'id: Score')
  await area.fill(authored)
  await click(panel, 'Body.gravity 연결 과정')
  await select(panel, 'Body.gravity 입력 교체', '1')
  await panel.getByText('Player.tension', { exact: true }).first().waitFor()
  const [downloaded] = await Promise.all([page.waitForEvent('download'), click(panel, '신호 파일 저장')])
  const name = 'edited.signals.yaml'
  await downloaded.saveAs(join(dir, name))
  const yaml = await readFile(join(dir, name), 'utf8')
  const stored = parse(yaml)
  const original = parse(authored)
  const [first, last] = original.bindings
  assert.deepEqual(stored.bindings, [
    { ...first, signal: { ...first.signal, source: last.signal.source } },
    last,
  ])
  const read = ['explain', 'cause', 'Body.gravity', '--at', '1s']
  const prior = call([...read, '-f', name]).value
  assert.equal(prior.value, 15.5)
  const change = { kind: 'source', target: first.target.ref, source: first.signal.source }
  const edited = call(['edit', 'signals', '-f', name, '--with', '-'], 0, json(change)).value
  assert.deepEqual(edited, original)
  await save('from-cli.signals', edited)
  await click(panel, '신호 취소')
  await panel.locator('input[type=file]').setInputFiles({
    name: 'from-cli.signals.yaml',
    mimeType: 'text/yaml',
    buffer: Buffer.from(stringify(edited)),
  })
  await page.waitForFunction(() => document.querySelector('textarea')?.value.includes('id: Score'))
  await click(panel, '게임에 연결')
  await loaded(page, 1)
  await click(panel, '1초에서 확인')
  await panel.getByText('11 m/s2', { exact: true }).waitFor()
  await shot(page, dir, 'routed')
  const broken = authored.replace(/^ *- \{ kind: remap.*$/m, '')
  await writeFile(join(dir, 'invalid.signals.yaml'), broken)
  await area.fill(broken)
  await click(panel, '진단 위치 열기')
  const selected = await area.evaluate((e) => [e.selectionStart, e.selectionEnd])
  const diagnostic = call(['compile', 'signals', '-f', 'invalid.signals.yaml'], 1)
  const inspected = inspectSignals(broken)
  assert.ok(!inspected.result.ok)
  assert.deepEqual(diagnostic.error, inspected.result.error)
  assert.equal(diagnostic.error.code, 'unit.mismatch')
  const where = diagnostic.locations[0]
  assert.deepEqual(where.source, diagnostic.error.path)
  assert.deepEqual(selected, [where.start.offset, where.end.offset])
  assert.equal(broken.slice(...selected), 'm/s2')
  assert.ok(await button(panel, '게임에 연결').isDisabled())
  assert.equal((await stats(page)).revision, 1)
  await shot(page, dir, 'fault')
  // A headless client reads only the machine diagnostic and the requested transfer range.
  const [section, index] = diagnostic.error.path
  const row = parse(broken)[section][index]
  const repair = {
    kind: 'steps',
    target: row.target.ref,
    steps: [
      ...row.signal.steps,
      { kind: 'remap', from: row.signal.source.range, to: { ...row.target.range, min: 2 } },
    ],
  }
  const repaired = call(
    ['edit', 'signals', '-f', 'invalid.signals.yaml', '--with', '-'],
    0,
    json(repair),
  ).value
  assert.deepEqual(repaired, original)
  const next = call([...read, '--stdin'], 0, json(repaired)).value
  assert.equal(next.value, 11)
  await save('repair', { change, prior, diagnostic, selected, repair, repaired, next })
  console.log('PASS browser signal, CLI target replacement, original spans and headless unit repair')

  // Assemble a named rule in the CLI and edit its coefficient in an actual derived canvas.
  await save('damage', event('damage'))
  const wound = call(
    ['create', 'rule', 'wound', '-f', 'damage.json', '--effects', '-'],
    0,
    json(increment('Health', -20)),
  ).value
  const pilot = entity('Pilot', component('Health', 100), wound)
  const initial = call(['create', 'game', '--stdin'], 0, json(pilot)).value
  const inputs = [0.125, 0.375, 0.625].map((at) => cue(seconds(at), 'damage', 1, 'Pilot'))
  const file = { ...sky, name: 'Flight', simulation: { game: initial, bindings: [], inputs } }
  await save('from-cli.world', file)
  const studio = await open(1570, 956, '&project=open')
  await studio.getByLabel('프로젝트 월드 파일').setInputFiles(join(dir, 'from-cli.world.json'))
  await ready(studio)
  const ids = await openSheet(studio, '실행 분석')
  const inspect = async (name) => {
    await reveal(studio, ids[name])
    return tool(studio, ids[name])
  }
  const tree = await inspect('tree')
  await click(tree, 'Pilot 선택')
  const rules = await inspect('rules')
  await click(rules, 'wound 규칙 편집')
  await fill(rules, '효과 값', 15)
  await click(rules, '규칙 적용')
  await loaded(studio, 1)
  const saved = await download(studio, dir, button(studio, '월드 저장'), 'flight.world.json')
  const expected = game(
    entity(
      'Pilot',
      component('Health', 100),
      rule('wound', when(event('damage'), increment('Health', -15))),
    ),
  )
  assert.deepEqual(
    normalizeGame(compileGame(saved.simulation.game)),
    normalizeGame(compileGame(expected)),
  )
  assert.deepEqual(saved.simulation.inputs, inputs)
  const graph = await inspect('graph')
  const plan = await download(studio, dir, button(graph, '계획 JSON 저장'), 'plan.json')
  const id = plan.units[0].id
  assert.deepEqual(plan, call(['explain', 'plan', 'flight.world.json', '--unit', id]).value)
  const trace = await inspect('trace')
  await click(trace, '추적 시작')
  await studio.waitForFunction(() =>
    document.querySelector('.play-controls code')?.textContent?.match(/^([1-9]|0\.[7-9])/),
  )
  await click(trace, '일시 정지')
  await click(trace, '현재 원인 조회')
  const cause = await download(studio, dir, button(trace, '원인 JSON 저장'), 'cause.json')
  assert.equal(cause.value, 55)
  const recording = await download(studio, dir, button(trace, '입력 기록 JSON 저장'), 'recording.json')
  assert.deepEqual(recording, inputs)
  const metrics = await inspect('metrics')
  await click(metrics, '지표 조회')
  const telemetry = await download(studio, dir, button(metrics, '실행 기록 JSON 저장'), 'telemetry.json')
  const world = ['flight.world.json', '--replay', 'recording.json']
  const at = ['--tick', String(cause.tick)]
  assert.deepEqual(call(['inspect', 'telemetry', ...world, ...at]).value, telemetry)
  const sim = compileGame(expected, { telemetry: { level: 'detail' } }).create({
    seed: saved.seed,
    inputs,
  })
  const checkpoints = []
  for (const tick of [0, 124999, 125000, 374999, 375000, 625000, cause.tick]) {
    sim.advanceToTick(tick)
    const sdk = sim.explainCause(ref('Pilot', 'Health'))
    assert.ok(sdk.ok)
    const observed = call(['explain', 'cause', 'Pilot.Health', ...world, '--tick', String(tick)]).value
    assert.deepEqual(observed, sdk.value)
    if (tick === cause.tick) assert.deepEqual(observed, cause)
    checkpoints.push({ tick, value: observed.value })
  }
  sim.dispose()
  assert.deepEqual(
    checkpoints.map((x) => x.value),
    [100, 100, 85, 85, 70, 55, 55],
  )
  await shot(studio, dir, 'execution')
  await save('roundtrip', { before: initial, after: expected, inputs, checkpoints, unit: id })
  console.log('PASS CLI rule, browser canvas, SDK and CLI tick/trace/plan equivalence', dir)
})
