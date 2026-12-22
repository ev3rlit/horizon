import assert from 'node:assert/strict'
import { offline } from '../../scripts/offline-play.mjs'
import { measure } from '../../scripts/play-metrics.mjs'
const session = await offline('Inkfold')
const { press, click, capture, advance } = session
try {
  await session.open()
  await capture('first')
  await click('#down')
  await advance(100)
  await capture('wrong')
  await click('#cancel')
  await advance(200)
  await click('#across')
  await advance(100)
  await capture('mirror')
  assert.equal(await session.page.evaluate(() => window.playback.audio.started), 0)
  await click('#confirm')
  for (const frame of ['lift', 'turn', 'fall', 'hit', 'bloom', 'vanish', 'cleared']) {
    await advance(154)
    await capture(frame)
  }
  assert.match(await session.page.locator('#message').textContent(), /풀리다/)
  assert.equal((await session.page.evaluate(() => window.playback.audio.started)) > 0, true)
  await measure(
    session,
    'crease',
    async (page) => {
      await page.waitForTimeout(310)
      await click('#across')
      await page.waitForTimeout(910)
      await click('#confirm')
      await page.waitForTimeout(2210)
      assert.match(await page.locator('#message').textContent(), /풀리다/)
    },
    { record: true },
  )
} finally {
  await session.close()
}
