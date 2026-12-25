import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { browserTest } from './browser.mjs'

const root = process.env.OUT ?? 'artifacts/audio-device'
await mkdir(root, { recursive: true })
await browserTest(async (browser, url) => {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(url + '/examples/studio/tests/bench.html')
  const result = await page.evaluate(async () => {
    const {
      audioGraph,
      bus,
      control,
      gain,
      looping,
      mix,
      sampleSource,
      speaker,
      compileAudioGraph,
      connectAudio,
    } = await import('/packages/engine/src/audio/index.ts')
    const { normalized } = await import('/packages/engine/src/units/index.ts')
    const { seconds } = await import('/packages/engine/src/chrono/units.ts')
    const unwrap = (r) => {
      if (!r.ok) throw Error(JSON.stringify(r.error))
      return r.value
    }
    const ctx = new OfflineAudioContext(2, 2048, 48000)
    const plan = compileAudioGraph(
      audioGraph(
        'Probe',
        bus('pulse', sampleSource('note')),
        bus('loop', looping('note')),
        bus('copy', mix('loop'), gain(0.25)),
        bus('echo', mix('loop', 'copy'), gain(control('echo', normalized()))),
        speaker('leftAndRight', mix('pulse', 'echo'), 0.5),
      ),
    )
    const note = ctx.createBuffer(2, 128, ctx.sampleRate)
    note.getChannelData(0).fill(0.25)
    note.getChannelData(1).fill(-0.125)
    const playback = unwrap(connectAudio(plan, ctx, { note }))
    unwrap(playback.start({ echo: 0.5 }, 0))
    const refused = playback.update({ echo: 1.1 }, 256 / ctx.sampleRate)
    unwrap(playback.update({ echo: 1 }, 512 / ctx.sampleRate))
    unwrap(playback.fade(1536 / ctx.sampleRate, seconds(0)))
    const buffer = await ctx.startRendering()
    let max = 0,
      mismatches = 0
    for (let c = 0; c < 2; c++) {
      const out = buffer.getChannelData(c)
      for (let i = 0; i < out.length; i++) {
        const sum = (i < 128 ? 1 : 0) + (i < 512 ? 0.625 : i < 1536 ? 1.25 : 0)
        const expected = (c ? -0.125 : 0.25) * sum * 0.5
        if (out[i] !== expected) mismatches++
        max = Math.max(max, Math.abs(out[i] - expected))
      }
    }
    unwrap(playback.close())
    return { mismatches, max, state: playback.state, rejection: refused.error?.code }
  })
  assert.deepEqual(result, { mismatches: 0, max: 0, state: 'closed', rejection: 'audio.range' })
  // The test page routes no audio to hardware. Use a real offline graph and
  // decoding, with a controllable clock and an explicit async decode barrier.
  const sessions = await page.evaluate(async () => {
    const { Ambience } = await import('/examples/studio/player/ambience.ts')
    const devices = [],
      failures = []
    let release, loading
    const gate = new Promise((resolve) => {
      release = resolve
    })
    const entered = new Promise((resolve) => {
      loading = resolve
    })
    const original = window.AudioContext
    window.AudioContext = class extends OfflineAudioContext {
      record = { closed: 0, created: 0, disconnected: 0, started: 0 }
      constructor() {
        super(2, 256, 44100)
        devices.push(this.record)
      }
      async resume() {}
      async close() {
        this.record.closed++
      }
      get state() {
        return this.record.closed ? 'closed' : 'running'
      }
      async decodeAudioData(data) {
        loading()
        await gate
        return super.decodeAudioData(data)
      }
      createBufferSource() {
        const node = super.createBufferSource()
        const start = node.start.bind(node),
          disconnect = node.disconnect.bind(node)
        this.record.created++
        node.start = (...args) => {
          this.record.started++
          return start(...args)
        }
        node.disconnect = () => {
          this.record.disconnected++
          return disconnect()
        }
        return node
      }
    }
    try {
      const field = { wind: 0.6, high: 3000, water: 0.3, cutoff: 2550, pan: -0.4 }
      const pending = new Ambience((e) => failures.push(e))
      const preparing = pending.start(false, () => field)
      await entered
      pending.close()
      release()
      await preparing
      pending.close()
      let reads = 0
      let notify
      const stopped = new Promise((resolve) => {
        notify = resolve
      })
      const live = new Ambience((e) => {
        failures.push(e)
        notify()
      })
      await live.start(true, () => (++reads === 1 ? field : { ...field, pan: 2 }))
      let timeout
      try {
        await Promise.race([
          stopped,
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(Error('Missing control failure')), 5000)
          }),
        ])
      } finally {
        clearTimeout(timeout)
        live.close()
      }
      await new Promise((resolve) => setTimeout(resolve, 300))
      return { devices, reads, failures }
    } finally {
      window.AudioContext = original
    }
  })
  assert.equal(sessions.reads, 2)
  assert.equal(sessions.failures.length, 1)
  assert.equal(sessions.failures[0].code, 'audio.range')
  assert.deepEqual(sessions.failures[0].path, ['controls', 'pan'])
  assert.equal(sessions.devices.length, 2)
  assert.equal(sessions.devices[0].started, 0)
  assert.equal(sessions.devices[1].started, 2)
  for (const { created, closed, disconnected } of sessions.devices) {
    assert.equal(created, disconnected)
    assert.equal(closed, 1)
  }
  assert.deepEqual(errors, [])
  const report = JSON.stringify({ result, sessions }, null, 2)
  await writeFile(join(root, 'report.json'), report + '\n')
  console.log(report)
  await page.close()
})
