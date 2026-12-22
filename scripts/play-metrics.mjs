// Real-time measurement runs independently of video encoding. The browser is
// driven through the same offline entry point and player-owned saves as smoke.
import { join } from 'node:path'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { cpus, release, platform, totalmem } from 'node:os'

function monitor(record) {
  let active = false
  const frames = [],
    inputs = [],
    sounds = []
  const observe = new MutationObserver((changes) => {
    if (active && frames.length) frames.at(-1).mutations += changes.length
  })
  observe.observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
  const raf = requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (fn) =>
    raf((t) => {
      if (!active) return fn(t)
      const at = performance.now()
      fn(t)
      const end = performance.now()
      frames.push({ t, at, end, mutations: 0 })
      for (let i = inputs.length - 1; i >= 0; i--) {
        if (inputs[i].end) break
        inputs[i].end = end
      }
    })
  for (const type of ['pointerdown', 'click', 'keydown'])
    window.addEventListener(
      type,
      (event) => {
        if (!active || !event.isTrusted) return
        const target = event.target.closest('button') || event.target
        inputs.push({
          type,
          name: event.code || target.id || target.getAttribute('aria-label') || target.tagName,
          at: performance.now(),
        })
      },
      true,
    )
  const onset = new WeakMap()
  const set = AudioParam.prototype.setValueAtTime
  AudioParam.prototype.setValueAtTime = function (value, time) {
    if (!onset.has(this)) onset.set(this, value)
    return set.call(this, value, time)
  }
  const start = OscillatorNode.prototype.start
  OscillatorNode.prototype.start = function (...args) {
    if (active)
      sounds.push({
        at: performance.now(),
        type: this.type,
        frequency: onset.get(this.frequency) ?? this.frequency.value,
        delay: Math.max(0, (args[0] || 0) - this.context.currentTime),
      })
    return start.apply(this, args)
  }
  let recorder, audioStart
  const chunks = []
  if (record) {
    // Mirror only this tab's Web Audio destination. No microphone or OS capture.
    const connect = AudioNode.prototype.connect
    let tap
    AudioNode.prototype.connect = function (destination, ...args) {
      if (destination instanceof AudioDestinationNode) {
        if (!tap) {
          tap = this.context.createMediaStreamDestination()
          recorder = new MediaRecorder(tap.stream, { mimeType: 'audio/webm;codecs=pcm' })
          recorder.ondataavailable = (e) => chunks.push(e.data)
          audioStart = performance.timeOrigin + performance.now()
          recorder.start()
        }
        connect.call(this, tap)
      }
      return connect.call(this, destination, ...args)
    }
  }
  window.measured = {
    start() {
      active = true
      return performance.timeOrigin + performance.now()
    },
    stop() {
      active = false
      return { frames, inputs, sounds, epoch: performance.timeOrigin, ended: performance.now() }
    },
    async audio() {
      if (!recorder) return null
      await new Promise((resolve) => {
        recorder.onstop = resolve
        recorder.stop()
      })
      const stream = await new Promise((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result)
        reader.readAsDataURL(new Blob(chunks, { type: 'audio/webm' }))
      })
      return { audioStart, base64: stream.split(',')[1] }
    },
  }
}
const distribution = (values) => {
  const numbers = [...values].sort((a, b) => a - b)
  const at = (q) => Number(numbers[Math.ceil(numbers.length * q) - 1].toFixed(3))
  return numbers.length
    ? { n: numbers.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) }
    : { n: 0 }
}
async function movie(session, name) {
  const { page, cdp, output } = session
  // Long runs can produce thousands of frames. Keep timestamps in memory
  // and acknowledge each frame after writing it, so Chrome limits the queue.
  const folder = await mkdtemp(join(output, name + '-recording-'))
  const frames = []
  const pending = new Set()
  let failure
  const store = (data, at) => {
    const file = frames.length + '.jpg'
    frames.push({ file, at })
    return writeFile(join(folder, file), Buffer.from(data, 'base64'))
  }
  const receive = ({ data, metadata, sessionId }) => {
    const job = store(data, metadata.timestamp * 1000)
      .catch((error) => {
        failure ??= error
      })
      .then(() => cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {}))
      .finally(() => pending.delete(job))
    pending.add(job)
  }
  cdp.on('Page.screencastFrame', receive)
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 89, everyNthFrame: 1 })
  // A still page may never produce a screencast frame. Finish streaming
  // before sampling it so an in-flight frame cannot overwrite the hold.
  let stopped = false
  let held
  async function stopVideo() {
    if (stopped) return
    await cdp.send('Page.stopScreencast')
    cdp.off('Page.screencastFrame', receive)
    stopped = true
    await Promise.all(pending)
    if (failure) throw failure
  }
  const capture = async () => {
    const at = await page.evaluate(() => performance.timeOrigin + performance.now())
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 89 })
    await store(data, at)
  }
  async function hold() {
    await stopVideo()
    await page.evaluate(
      () =>
        new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
    await capture()
    held = frames.at(-1)
  }
  const encode = async () => {
    await stopVideo()
    const sound = await page.evaluate(() => window.measured.audio())
    assert.ok(sound?.base64, 'no sound reached speakers')
    assert.ok(frames.length > 5, 'no screencast')
    frames.sort((a, b) => a.at - b.at)
    const at = await page.evaluate(() => performance.timeOrigin + performance.now())
    if (at > frames.at(-1).at + 33) await capture()
    const entries = ['ffconcat version 1.0']
    for (let i = 0; i < frames.length; i++) {
      entries.push(
        "file '" + frames[i].file + "'",
        'option framerate 1000',
        'duration ' +
          Math.max(0.001, ((frames[i + 1]?.at || frames[i].at + 33) - frames[i].at) / 1000).toFixed(5),
      )
    }
    await writeFile(join(folder, 'sequence.txt'), entries.join('\n') + '\n')
    await writeFile(join(folder, 'game.webm'), Buffer.from(sound.base64, 'base64'))
    const offset = (sound.audioStart - frames[0].at) / 1000
    assert.ok(Math.abs(offset) < 30, 'clocks out of sync')
    const duration = (frames.at(-1).at - frames[0].at) / 1000
    const result = join(output, name + '.mp4')
    execFileSync(
      'ffmpeg',
      [
        '-loglevel',
        'error',
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        'sequence.txt',
        '-itsoffset',
        String(offset),
        '-i',
        'game.webm',
        // ffconcat can otherwise repeat the last inter-frame gap at EOF.
        '-t',
        String(duration + 0.033),
        '-vf',
        'fps=60,format=yuv420p',
        '-c:v',
        'libx264',
        '-crf',
        '17',
        '-preset',
        'veryfast',
        // A MediaStream can omit quiet stretches. Materialize their PTS
        // gaps so players that decode AAC sequentially stay synchronized.
        '-af',
        'aresample=async=1:first_pts=0,apad',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-movflags',
        '+faststart',
        result,
      ],
      { cwd: folder },
    )
    // Decode the actual track. Even if timestamps match the picture,
    // a stream with missing quiet packets is shorter when played back.
    const pcm = execFileSync(
      'ffmpeg',
      ['-loglevel', 'error', '-i', result, '-vn', '-ac', '1', '-ar', '1000', '-f', 's16le', 'pipe:1'],
      { maxBuffer: Math.ceil(3000 * (duration + 1)) },
    )
    const audioDuration = pcm.length / 2000
    assert.ok(Math.abs(audioDuration - duration) < 0.1, 'recording lost audio time')
    assert.ok(
      pcm.some((byte) => byte !== 0),
      'silent recording',
    )
    let still
    if (held) {
      // Compare the middle of the encoded hold with the final browser frame,
      // not a game-specific color or a synthetic image.
      const begin = (held.at - frames[0].at) / 1000
      assert.ok(duration - begin > 0.4, 'missing still screen')
      const pixels = (file, start = 0) =>
        execFileSync('ffmpeg', [
          '-loglevel',
          'error',
          ...(start > 0 ? ['-ss', String(start)] : []),
          '-i',
          file,
          '-frames:v',
          '1',
          '-vf',
          'scale=64:40,format=gray',
          '-f',
          'rawvideo',
          'pipe:1',
        ])
      const actual = pixels(result, (duration + begin) / 2)
      const expected = pixels(join(folder, frames.at(-1).file))
      assert.equal(actual.length, 64 * 40)
      assert.equal(actual.length, expected.length)
      const error = actual.reduce((n, p, i) => n + Math.abs(p - expected[i]), 0) / actual.length
      assert.ok(error < 6, 'recorded screen diverges from the held page by ' + error)
      still = { begin, meanLumaError: error }
    }
    return { frames: frames.length, duration, still, audioOffset: offset, audioDuration }
  }
  return {
    hold,
    encode,
    async close() {
      try {
        await stopVideo()
      } finally {
        await rm(folder, { recursive: true, force: true })
      }
    },
  }
}
export async function measure(session, name, play, { record = false, ready, prepare, ...options } = {}) {
  await session.open({ controlled: false, init: monitor, record, ...options })
  const { page, cdp, output } = session
  await ready?.(page)
  await prepare?.(page)
  const recording = record ? await movie(session, name) : null
  try {
    await cdp.send('Performance.enable')
    const counters = async () =>
      Object.fromEntries(
        (await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]),
      )
    const before = await counters()
    const started = await page.evaluate(() => window.measured.start())
    await play(page, recording?.hold)
    const data = await page.evaluate(() => window.measured.stop())
    const after = await counters()
    const video = await recording?.encode()
    const { frames, inputs, sounds } = data
    const summary = {
      machine: {
        cpu: cpus()[0].model,
        memory: totalmem(),
        os: platform() + ' ' + release(),
        ...session.journal.findLast((e) => e.open).open,
        surfaces: await session.surfaces(),
      },
      video,
      started,
      frameMs: distribution(
        frames
          .slice(1)
          .map((f, i) => f.t - frames[i].t)
          .filter((n) => n > 0),
      ),
      callbackMs: distribution(frames.map((f) => f.end - f.at)),
      inputToFrameEndMs: distribution(inputs.filter((i) => i.end).map((i) => i.end - i.at)),
      domChanges: frames.reduce((n, f) => n + f.mutations, 0),
      workMs: Object.fromEntries(
        ['ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'TaskDuration'].map((key) => [
          key,
          Number((1000 * (after[key] - before[key])).toFixed(3)),
        ]),
      ),
      sounds: sounds.length,
      live: await page.evaluate(() => window.playback.audio),
    }
    await writeFile(join(output, name + '.json'), JSON.stringify({ summary, ...data }, null, 2))
    console.log(name, JSON.stringify(summary))
    assert.ok(summary.frameMs.n > 5 && inputs.length && sounds.length)
    assert.ok(summary.machine.surfaces.length, 'no observed drawing context')
    assert.deepEqual(session.errors, [])
    return summary
  } finally {
    await recording?.close()
  }
}

// A normal-speed playthrough in a new, offline profile. Keep recording
// separate from the two unrecorded performance trials for each scene.
export async function recordJourney(session, seed, ready, play) {
  const wait = (ms) => session.page.waitForTimeout(Math.max(0, ms))
  const report = async (event, state) => {
    const ms = Math.round(await session.page.evaluate(() => performance.now()))
    session.log({ event, state, ms })
    console.log(ms, event, state)
  }
  session.log({ seed })
  return measure(
    session,
    'journey',
    async (page, hold) => {
      await wait(1550)
      await play({ page, wait, report })
      await wait(2480)
      await hold()
      await wait(1200)
    },
    {
      record: true,
      ready: async (page) => {
        await ready(page)
        assert.equal(await page.locator('#resume').isVisible(), false)
        await wait(450)
      },
    },
  )
}
