import assert from 'node:assert/strict'
import { parse } from 'yaml'
import { scenario, save, shortcut } from '../project/electron.mjs'
import { opened, quit, saved, idle } from '../project/steps.mjs'
import { control, forest } from '../project/fixture.mjs'
import { stats, settle } from '../launch.mjs'
import { add, click, closeTool, loaded, reveal, shot, tool } from '../actions.mjs'
import { emptyProject, openProject, createGame, fill, field, select } from './steps.mjs'
await scenario('debug', async ({ start, tmp, dir }) => {
  const f = await emptyProject(tmp)
  await start(async (ctx) => {
    const { page } = ctx
    await openProject(ctx, f)
    const { ids, revision } = await createGame(page, dir, undefined, undefined, false)
    await page.keyboard.press(shortcut + 's')
    await saved(page, revision)
    const disk = await f.read(forest)
    const live = 'runtime-inspector-1',
      copy = 'runtime-inspector-2',
      terminal = 'console-1'
    const runtime = tool(page, live),
      second = tool(page, copy),
      consolePanel = tool(page, terminal)
    const output = (p) => field(p, 'Player Health 실행값')
    const readings = []
    const capture = async (label, p = runtime) => {
      const m = await stats(page)
      readings.push({
        label,
        reading: await output(p).textContent(),
        revision: m.revision,
        run: m.playback,
      })
      await shot(page, dir, label)
    }
    await add(page, '실행 인스펙터')
    await click(runtime, '플레이 시작')
    await page.waitForFunction(() => window.editorMetrics().playback.time > 0)
    await capture('start')
    await click(runtime, '도구 메뉴')
    await click(page.getByRole('dialog'), '도구 복제')
    await reveal(page, copy)
    assert.equal(await output(second).textContent(), '100')
    await add(page, '콘솔')
    await select(consolePanel, '이벤트', 'damage')
    await fill(consolePanel, '값', '')
    await click(consolePanel, '이벤트 전달')
    await consolePanel.getByRole('alert').waitFor()
    assert.equal((await stats(page)).playback.inputs, 0)
    await fill(consolePanel, '값', 1)
    await click(consolePanel, '이벤트 전달')
    assert.equal(await output(second).textContent(), '80')
    await capture('after', second)
    await reveal(page, live)
    assert.equal(await output(runtime).textContent(), '80')
    assert.equal((await stats(page)).playback.inputs, 1)
    assert.equal((await stats(page)).playback.recent.length, 1)
    await click(runtime, '실행 재시작')
    await capture('restart')
    assert.deepEqual(
      readings.map((r) => r.reading),
      ['100', '80', '100'],
    )
    assert.deepEqual(await f.read(forest), disk)
    await reveal(page, ids.props)
    const props = tool(page, ids.props)
    await click(props, 'Health 편집')
    await fill(props, '초기값', 125)
    await click(props, '컴포넌트 적용')
    await loaded(page, 4)
    await reveal(page, live)
    await capture('old-revision')
    await click(runtime, '최신 편집본 적용')
    await capture('latest')
    assert.equal(await output(runtime).textContent(), '125')
    await click(page, '게임 실행 취소')
    await loaded(page, 5)
    await click(runtime, '최신 편집본 적용')
    assert.equal(await output(runtime).textContent(), '100')
    await reveal(page, ids.rules)
    const rules = tool(page, ids.rules)
    await click(rules, 'wound 규칙 편집')
    await click(rules, '규칙 원문 편집')
    const text = field(rules, '규칙 원문')
    const bad = (await text.inputValue()).replaceAll('"Health"', '"badTarget"')
    await text.fill(bad)
    await add(page, '문제')
    const problems = tool(page, 'problems-1')
    await shot(page, dir, 'problem')
    await problems.locator('.problem-row').click()
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '규칙 원문')
    assert.equal(await text.inputValue(), bad)
    assert.equal(
      await text.evaluate((el) =>
        el.value.slice(el.selectionStart, el.selectionEnd).replaceAll('"', ''),
      ),
      'badTarget',
    )
    await shot(page, dir, 'source')
    await click(rules, '편집 취소')
    await reveal(page, terminal)
    await closeTool(page, terminal)
    await reveal(page, copy)
    await closeTool(page, copy)
    assert.equal((await stats(page)).playback.subscriptions, 2)
    await reveal(page, live)
    await closeTool(page, live)
    const closed = (await stats(page)).playback
    assert.equal(closed.subscriptions, 0)
    assert.equal(closed.playing, false)
    await add(page, '실행 인스펙터')
    await click(runtime, '플레이 시작')
    await page.waitForFunction(() => window.editorMetrics().playback.time > 0)
    await page.getByRole('treeitem', { name: control, exact: true }).click()
    const prompt = page.getByRole('dialog', { name: '변경 내용 확인' })
    await prompt.getByText('내보내지 않은 배치', { exact: true }).waitFor()
    await click(prompt, '변경 버리기')
    await opened(page, control)
    await idle(page)
    await settle(page)
    const switched = (await stats(page)).playback
    assert.equal(switched.playing, false)
    assert.equal(switched.subscriptions, 0)
    assert.deepEqual(await f.read(forest), disk)
    const initial = parse(disk.toString()).simulation.game.entities[0].components[0].initial
    assert.equal(initial, 100)
    await save(dir, 'recording', { readings, closed, switched, initial })
    console.log(
      'PASS two views, one event, restart, latest, problem focus, disposal and document switch',
      readings.map((r) => r.reading),
      closed,
      switched,
    )
    await quit(ctx)
  })
})
