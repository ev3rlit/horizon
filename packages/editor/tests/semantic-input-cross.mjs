import assert from 'node:assert/strict'
import { run } from './launch.mjs'

await run(async ({ open, save }) => {
  const page = await open(1320, 840, '&sample=semantic-input')
  const read = async (label) => JSON.parse(await page.getByLabel(label, { exact: true }).textContent())
  for (const grounded of [true, false]) {
    await page.getByLabel('입력 채널', { exact: true }).waitFor()
    const host = await page.evaluateHandle(async (grounded) => {
      const fixture = await import('/tests/semantic-input-fixture.tsx')
      return fixture.mount(grounded)
    }, grounded)
    await page.locator('.si-event').filter({ hasText: 'triggered' }).click()
    const before = await host.evaluate((app) => app.trace())
    assert.deepEqual(before.responses, [])
    assert.equal(await page.getByLabel('게임 응답').count(), 0)
    assert.equal(await host.evaluate((app) => app.cursor()), 0)
    assert.equal(await host.evaluate((app) => app.commit()), Number(grounded))
    const { recording } = await host.evaluate((app) => app.record())
    const { trace, responses } = await host.evaluate((app) => app.trace())
    const event = await read('입력 사건')
    assert.deepEqual(
      event,
      recording.events.find((entry) => entry.phase === 'triggered'),
    )
    assert.equal(event.actionId, 'Jump')
    assert.equal(event.causes[0].mapping, 'Character.jumpKey')
    assert.equal(event.causes[0].channel, 'keyboard.Space')
    assert.equal(event.causes[0].sourceId, 'cli')
    assert.deepEqual(await read('입력 추적'), trace.toReversed())
    assert.deepEqual(await read('게임 응답'), responses)
    assert.equal(responses.length, 1)
    const [reply] = responses
    for (const key of [
      'scope',
      'generation',
      'player',
      'actionId',
      'sequence',
      'atUs',
      'cut',
      'revision',
    ])
      assert.equal(reply[key], event[key])
    assert.equal(reply.transition, 'Pressed')
    assert.equal(reply.outcomes[0].kind, grounded ? 'Activated' : 'AbilityTriggerRejected')
    assert.deepEqual(reply.outcomes[0].failures, grounded ? [] : ['OwnerRequirements'])
    assert.equal(await host.evaluate((app) => app.cursor()), event.sequence)
    await save(grounded ? 'approved' : 'denied', { event, trace, responses })
    await page.getByRole('button', { name: '기록', exact: true }).click()
    await page.getByLabel('재생 경로').selectOption('semantic')
    await page.getByRole('button', { name: '격리 재생' }).click()
    await page.locator('.si-event').filter({ hasText: 'triggered' }).click()
    assert.deepEqual(await read('입력 사건'), event)
    assert.equal(await page.getByLabel('게임 응답').count(), 0)
    assert.equal(await page.getByLabel('입력 추적').count(), 0)
    await host.dispose()
    if (grounded) await page.reload()
  }
})
