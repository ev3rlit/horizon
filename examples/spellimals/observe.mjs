import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { offline } from '../../scripts/offline-play.mjs'

// Real elapsed time, fresh profile, network disabled. Only two player inputs.
// Record in-page frame intervals separately from the slower CDP snapshots.
const seconds = Number(process.argv[2] ?? 1800)
assert.ok(Number.isSafeInteger(seconds) && seconds > 0)
const play = await offline('Spellimals', { controlled: false, viewport: { width: 1280, height: 800 } })
const samples = []
try {
  await play.open()
  const page = play.page
  await page.waitForSelector('#game[data-phase=ready]')
  await play.click('#auto')
  await play.click('#start')
  const started = performance.now()
  console.log('Watching', seconds, 'seconds in', play.output)
  await page.evaluate(() => {
    let previous
    const deltas = []
    function observe(t) {
      if (previous && window.__THREE_GAME_DIAGNOSTICS__?.phase === 'battle') deltas.push(t - previous)
      previous = t
      requestAnimationFrame(observe)
    }
    requestAnimationFrame(observe)
    window.readSample = () => {
      const values = deltas.splice(0).sort((a, b) => a - b)
      const percentile = (q) => Math.round(values[Math.floor(values.length * q)] || 0)
      return {
        ...window.__THREE_GAME_DIAGNOSTICS__,
        visible: !document.hidden,
        playing: document.getElementById('auto').getAttribute('aria-pressed'),
        audio: { ...window.playback.audio },
        frames: values.length,
        p50: percentile(0.5),
        p95: percentile(0.95),
      }
    }
  })
  let at = 0
  while (at < seconds) {
    at = Math.min(seconds, at + 30)
    await page.waitForTimeout(Math.max(0, started + at * 1000 - performance.now()))
    const data = await page.evaluate(() => window.readSample())
    const heap = await play.cdp.send('Runtime.getHeapUsage')
    const entry = {
      seconds: Math.round((performance.now() - started) / 1000),
      ...data,
      heapMiB: Math.round(heap.usedSize / 1048576),
    }
    samples.push(entry)
    play.log(entry)
    console.log(at + 's', data.phase, 'round', data.round, 'actors', data.actors, 'p95', data.p95 + 'ms')
    assert.ok(data.visible)
    assert.equal(data.playing, 'true')
    assert.ok(['battle', 'result'].includes(data.phase))
    assert.deepEqual(play.errors, [])
    if (samples.length > 1)
      assert.ok(data.round > samples.at(-2).round || data.tick > samples.at(-2).tick)
    if (at === 30 || at % 300 === 0 || at === seconds) await play.capture('watch-' + at)
    await writeFile(join(play.output, 'watch.json'), JSON.stringify(samples, null, 2))
  }
  const log = await page.evaluate(() => JSON.parse(localStorage.getItem('spellimals.v1.journey')).log)
  await writeFile(join(play.output, 'replay.json'), JSON.stringify(log))
  if (seconds >= 60) assert.ok(log.turns.length > 0)
  console.log('Completed', log.turns.length, 'rounds with rewards')
} finally {
  await play.close()
}
