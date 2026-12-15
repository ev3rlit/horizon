// Verify the unedited MediaRecorder files without requiring a project
// server. Use a real-time Chromium replay and two independent demux modes.
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright'
import { sites } from './alpine-cases.mjs'

const root = resolve(process.env.OUT ?? 'artifacts/alpine-listen')
const notes = JSON.parse(await readFile(join(root, 'results.json'), 'utf8'))
const browser = await chromium.launch({
  chromiumSandbox: true,
  executablePath: process.env.CHROMIUM_PATH,
  headless: true,
})
const report = {
  chromium: browser.version(),
  ffmpeg: spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' }).stdout.split('\n')[0],
  recordings: {},
}
function decode(file, bypass = false) {
  const r = spawnSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-xerror',
      ...(bypass ? ['-fflags', '+noparse+nofillin'] : []),
      '-i',
      file,
      '-map',
      '0:a:0',
      '-c:a',
      'pcm_f32le',
      '-f',
      'hash',
      '-',
    ],
    { encoding: 'utf8' },
  )
  assert.equal(r.status, 0, r.stderr)
  // FFmpeg 8.0.x can pass a zero-length flush to opus_parse at EOF.
  // https://github.com/FFmpeg/FFmpeg/commit/618fc15e65
  const warning = r.stderr.trim().replace(/0x[0-9a-f]+/g, 'address')
  if (warning) {
    assert.equal(bypass, false)
    assert.match(warning, /^\[opus @ address\] Error parsing Opus packet header\.$/)
  }
  const pcm = r.stdout.trim().split('=')[1]
  assert.match(pcm, /^[a-f0-9]{64}$/)
  return { pcm, warning }
}
try {
  for (const id of sites) {
    const file = join(root, id + '.webm')
    const sha256 = createHash('sha256')
      .update(await readFile(file))
      .digest('hex')
    assert.equal(sha256, notes[id].sha256)
    const regular = decode(file),
      direct = decode(file, true)
    assert.equal(regular.pcm, direct.pcm)
    const page = await browser.newPage({ viewport: { width: 960, height: 480 } })
    await page.goto(pathToFileURL(file).href, { waitUntil: 'domcontentloaded' })
    const data = await page.evaluate(async (secs) => {
      const v = document.querySelector('video')
      v.muted = true
      v.playbackRate = 1
      v.currentTime = 0
      let callbacks = 0,
        tail = 0
      const observe = (t, info) => {
        callbacks++
        tail = info.mediaTime
        if (!v.ended) v.requestVideoFrameCallback(observe)
      }
      v.requestVideoFrameCallback(observe)
      const end = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('playback did not end')), 1000 * (15 + secs * 1.5))
        v.onended = () => {
          clearTimeout(timer)
          resolve()
        }
        v.onerror = () => reject(Error('playback ' + v.error?.message))
      })
      const start = performance.now()
      await v.play()
      await end
      const q = v.getVideoPlaybackQuality()
      return {
        duration: v.currentTime,
        elapsed: (performance.now() - start) / 1000,
        callbacks,
        tail,
        total: q.totalVideoFrames,
        dropped: q.droppedVideoFrames,
        corrupted: q.corruptedVideoFrames,
        audioBytes: v.webkitAudioDecodedByteCount,
        error: v.error?.message ?? null,
      }
    }, notes[id].duration)
    console.log(id, data)
    assert.equal(data.error, null)
    assert.ok(data.total >= notes[id].frames - 1)
    assert.ok(data.callbacks > 10 && Math.abs(data.tail - notes[id].duration) < 0.35)
    assert.ok(Math.abs(data.duration - notes[id].duration) < 0.7)
    if (data.audioBytes !== undefined) assert.ok(data.audioBytes > 0)
    if (data.corrupted !== undefined) assert.equal(data.corrupted, 0)
    report.recordings[id] = { sha256, regular, direct, data }
    await page.close()
  }
  await writeFile(join(root, 'replay.json'), JSON.stringify(report, null, 2) + '\n')
} finally {
  await browser.close()
}
