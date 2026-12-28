// Save the whole workspace, including the moving slider. Frame timestamps come
// from Chrome. The video is never used for the latency measurements.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { session } from './browser'
import { controls } from './parameters'

await session(process.argv.slice(2), async ({ folder, page, click, waitPhase, step }) => {
  const client = await page.context().newCDPSession(page)
  const frames: Array<{ time: number; data: string }> = []
  client.on('Page.screencastFrame', (event) => {
    if (event.metadata.timestamp !== undefined)
      frames.push({ time: event.metadata.timestamp, data: event.data })
    void client.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => {})
  })
  await click('측면')
  await waitPhase('settled')
  const rect = await page.locator('#talus-bedLength').boundingBox()
  assert.ok(rect)
  const { min, max } = controls.bedLength
  const x = (value: number) => rect.x + 7.5 + ((rect.width - 15) * (value - min)) / (max - min)
  const y = rect.y + rect.height * 0.5
  const mouse = page.mouse
  await mouse.move(x(1580), y)
  await client.send('Page.startScreencast', { format: 'jpeg', quality: 95, everyNthFrame: 1 })
  try {
    async function move(a: number, b: number, ms: number) {
      await mouse.move(x(a), y)
      await mouse.down()
      const start = performance.now()
      while (true) {
        const u = Math.min(1, (performance.now() - start) / ms)
        await mouse.move(x(a + (b - a) * u * u * (3 - 2 * u)), y)
        if (u >= 1) break
        await delay(8)
      }
      await mouse.up()
      await waitPhase('settled', b)
    }
    await delay(500)
    await move(1580, 2080, 2200)
    await click('후방 ¾')
    await waitPhase('settled')
    await move(2080, 1580, 2350)
    await delay(420)
  } finally {
    await client.send('Page.stopScreencast')
    await client.detach()
  }
  assert.ok(frames.length > 10)
  const lines = frames.flatMap(({ time, data }, i) => {
    const name = 'frame-' + String(i).padStart(4, '0') + '.jpg'
    writeFileSync(join(folder, name), Buffer.from(data, 'base64'))
    const dt = i === frames.length - 1 ? 0.55 : Math.max(0.001, frames[i + 1].time - time)
    return ['file ' + name, 'duration ' + dt]
  })
  lines.push(lines.at(-2)!)
  writeFileSync(join(folder, 'clip.txt'), lines.join('\n') + '\n')
  step(
    'frames',
    frames.map((f) => f.time),
  )
})
