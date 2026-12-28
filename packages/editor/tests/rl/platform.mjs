// PRODUCTION=1 node tests/rl/platform.mjs after the editor build.
// Synthetic cart balances exercise the portable format without a training service.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { ready, root, run, settle, stats } from '../launch.mjs'
import { button, fresh, search, testId, tile } from './canvas.mjs'

const record = join(root, 'docs/features/reinforcement-learning-editor/v3/record')

await run(async ({ open, dir }) => {
  const page = await open(1600, 1120)
  await ready(page)
  const requests = []
  page.on('request', (req) => {
    if (
      req.url().includes('/rl/v1/') ||
      /\/(Sample-|World-|screen-|tactical-|spellimals-|examples\/spellimals\/)/.test(req.url())
    )
      requests.push(req.url())
  })

  const board = await fresh(page)
  const before = await stats(page)
  const url = page.url()
  const input = await search(page, board, '강화학습 기본 배치', { x: 32, y: 28 })
  await input.press('Enter')
  await button(page, '여기에 삽입').click()
  await tile(page, 'session').waitFor()
  await settle(page)
  const placed = await stats(page)
  assert.equal(page.url(), url)
  assert.equal(placed.activeTab, before.activeTab)
  assert.equal(placed.workspace.objects.length, before.workspace.objects.length + 6)
  assert.equal(placed.notes.bindings.length, (before.notes.bindings?.length ?? 0) + 5)

  const tools = page.locator('[data-rl-kind]')
  const monitorOnly = async () => {
    assert.deepEqual(await tools.evaluateAll((all) => all.map((el) => el.dataset.rlKind).sort()), [
      'rl-checkpoints',
      'rl-environment',
      'rl-environments',
      'rl-metrics',
      'rl-returns',
      'rl-session',
    ])
    assert.doesNotMatch(
      (await tools.allInnerTexts()).join(' '),
      /Spellimals|손패|전투|정책 비교|아레나 예제/i,
    )
    assert.equal(await testId(page, 'arena').count(), 0)
  }
  await monitorOnly()
  await testId(tile(page, 'session'), 'files').setInputFiles(record)
  const returns = testId(page, 'returns')
  await returns.waitFor()
  assert.equal(await returns.getAttribute('data-count'), '6')
  // The final episode uses cart-3's two contributions, ignoring both other slots.
  assert.match(await returns.innerText(), /1\.25/)
  assert.match(await tile(page, 'session').innerText(), /Cart balance/)
  const metrics = testId(page, 'monitor-metrics')
  assert.match(await metrics.innerText(), /target\/error/)
  assert.match(await metrics.innerText(), /0\.09/)
  const checkpoints = testId(page, 'checkpoints')
  assert.equal(await checkpoints.locator('summary').count(), 2)
  await checkpoints.getByText('두 번째 정책', { exact: true }).click()
  await checkpoints.getByText('balance-b', { exact: true }).waitFor()

  const lanes = testId(page, 'environments')
  const view = tile(page, 'environment')
  const current = testId(page, 'environment')
  const sample = async (key) => {
    await view.locator('[data-rl-key="' + key + '"]').waitFor()
    await testId(current, 'observation-map').waitFor()
  }
  assert.equal(await lanes.locator('button[data-slot]').count(), 3)
  await sample('cart-1-4')
  const second = lanes.locator('button[data-slot="cart-2"]')
  await second.click()
  await sample('cart-2-4')
  assert.equal(await second.getAttribute('aria-pressed'), 'true')
  assert.equal(await current.getAttribute('data-slot'), 'cart-2')
  assert.match(await current.innerText(), /0\.0625/)

  await button(view, '이전 스텝').click()
  await sample('cart-2-3')
  assert.match(await current.innerText(), /-0\.125/)
  assert.equal(await second.getAttribute('data-rl-key'), 'cart-2-4')
  await button(view, '최신 따라가기').click()
  await sample('cart-2-4')
  assert.equal(await button(view, '최신 따라가기').count(), 0)
  await monitorOnly()
  assert.deepEqual(requests, [])
  await settle(page)
  const path = join(dir, 'training-monitor.png')
  await page.screenshot({ path })
  console.log('Training monitor', path)
  // An example-only tool can be placed independently. Loading an unrelated
  // source must not import the example or invoke its decoder.
  const other = await fresh(page)
  const filter = await search(page, other, '전투 재생')
  await filter.press('Enter')
  const replay = tile(page, 'replay')
  await testId(replay, 'files').setInputFiles(record)
  await replay.getByText(/이 도구는 Spellimals 학습 기록에만/).waitFor()
  assert.equal(await replay.locator('canvas').count(), 0)
  await button(page, '배치 실행 취소').click()
  const browse = await search(page, other, '스텝 기록')
  await browse.press('Enter')
  const list = tile(page, 'decisions')
  await testId(list, 'files').setInputFiles(record)
  await list.locator('tbody tr').last().waitFor()
  assert.equal(await list.locator('tbody tr').count(), 12)
  await list.locator('tbody button').nth(2).click()
  assert.equal(await list.locator('tbody button').nth(2).getAttribute('aria-pressed'), 'true')
  assert.deepEqual(requests, [])
})
