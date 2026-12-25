// Record the actual Player canvas while driving its public keyboard and
// pointer handlers. This deliberately does not call frameAt or seek.
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { desktop, packagedHash } from '../../../tests/desktop.mjs'
import { attachAudioProbe, enableAmbience } from './player-sound-probe.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'
import { worlds } from './landscape-host.mjs'

const alpine = process.argv.includes('--alpine')
const sound = process.argv.includes('--sound')
const paced = process.argv.includes('--paced')
if (sound && !alpine) throw Error('환경음 녹화에는 --alpine을 사용하세요.')
const out =
  process.env.OUT ??
  (paced
    ? 'artifacts/alpine-paced'
    : sound
      ? 'artifacts/alpine-listen'
      : alpine
        ? 'artifacts/alpine-walk'
        : 'artifacts/landscape-walk')
const width = Number(process.env.WIDTH ?? 1536),
  height = Math.round(width / 2.4)
const seconds = Number(process.env.WALK_SECONDS ?? 18)
assert.ok(seconds >= 4 && seconds <= 28 && width >= 960 && height * 2.4 === width)
await mkdir(out, { recursive: true })
const results = {}
for (const id of alpine ? ['07-jungfrau', '08-romsdalen'] : worlds) {
  const doc = JSON.parse(await readFile('examples/studio/worlds/' + id + '.json', 'utf8'))
  const bookmark = alpine ? doc.bookmarks[0].id : 'crest'
  const desert = id === '06-namib'
  const stream = await desktop(
    ['--player', '--world=' + id + '.json', '--gate', '--bookmark=' + bookmark],
    async ({ app, page, size }) => {
      await size(width, height)
      await page.waitForFunction((name) => document.title.endsWith(name), doc.name)
      await page.waitForFunction((w) => document.querySelector('canvas').width === w, width)
      const canvas = page.locator('canvas').first()
      const box = await canvas.boundingBox()
      await canvas.focus()
      await page.keyboard.press('t')
      await page.keyboard.press('i')
      await page.locator('#hud').filter({ hasText: '지표 추적 1.70 m' }).waitFor()
      let audio, appSha256
      if (sound) {
        appSha256 = await packagedHash(app)
        await attachAudioProbe(page)
        audio = (await enableAmbience(page, !!doc.water))[0]
        await delay(700)
      }
      const hud = await page.locator('#hud').innerText()
      await page.keyboard.press('h')
      await page.keyboard.press('Space')
      await page.mouse.move(box.x + width / 2, box.y + height / 2)
      await page.mouse.down()
      const sizeOf = await page.evaluate(
        ({ listen, paced }) => {
          const c = document.querySelector('canvas')
          // Only change when the recorder samples a finished canvas. Rendering,
          // input, audio and wall-clock timestamps remain live throughout.
          const stream = c.captureStream(paced ? 0 : 30)
          const [video] = stream.getVideoTracks()
          let pending, next, last
          const requests = []
          function sample() {
            const now = performance.now()
            if (next === undefined || (now >= next - 2 && now - last >= 22)) {
              video.requestFrame()
              requests.push(now)
              next = next === undefined || now >= next + 1000 / 30 ? now + 1000 / 30 : next + 1000 / 30
              last = now
            }
            pending = requestAnimationFrame(sample)
          }
          if (listen) stream.addTrack(window.fieldTrack())
          const mimeType = ['vp9', 'vp8']
            .map((codec) => 'video/webm;codecs=' + codec + (listen ? ',opus' : ''))
            .find((t) => MediaRecorder.isTypeSupported(t))
          const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 22000000 })
          const chunks = []
          rec.ondataavailable = (e) => {
            if (e.data.size) chunks.push(e.data)
          }
          window.finishWalk = () =>
            new Promise((resolve, reject) => {
              rec.onerror = (e) => reject(e.error)
              rec.onstop = () => {
                stream.getTracks().forEach((t) => t.stop())
                window.walkFile = new Blob(chunks, { type: rec.mimeType })
                const capture = paced
                  ? { method: 'requestFrame', requests }
                  : { method: 'captureStream(30)' }
                resolve({ mime: rec.mimeType, size: walkFile.size, capture })
              }
              if (pending !== undefined) cancelAnimationFrame(pending)
              rec.stop()
            })
          rec.start(1000)
          if (paced) sample()
          return [c.width, c.height]
        },
        { listen: sound, paced },
      )
      assert.deepEqual(sizeOf, [width, height])
      const start = performance.now()
      const smooth = (x) => {
        const u = Math.min(1, Math.max(0, x))
        return u * u * (3 - 2 * u)
      }
      await page.keyboard.down('w')
      if (desert) await page.keyboard.down('d')
      let walking = true
      for (let i = 1; i <= seconds * 40; i++) {
        const wait = start + i * 25 - performance.now()
        if (wait > 0) await delay(wait)
        // A saturated recorder may take longer than one input sample. Send
        // the current pointer target without queuing up stale mouse moves.
        if (alpine) i = Math.min(seconds * 40, Math.max(i, Math.floor((performance.now() - start) / 25)))
        const t = i / (seconds * 40)
        if (t > 0.73 && walking) {
          await page.keyboard.up('w')
          if (desert) await page.keyboard.up('d')
          walking = false
        }
        const turn = smooth((t - 0.08) / 0.37) - 1.58 * smooth((t - 0.48) / 0.43)
        const x = (desert ? -282 : 235) * turn
        const y = (desert ? 32 : 65) * Math.sin(2 * Math.PI * t) * Math.sin(Math.PI * t)
        await page.mouse.move(Math.round(box.x + width / 2 + x), Math.round(box.y + height / 2 + y))
      }
      await page.mouse.up()
      const elapsed = performance.now() - start
      const info = await page.evaluate(() => window.finishWalk())
      await page.keyboard.press('Space')
      await page.keyboard.press('i')
      await page.locator('#hud').waitFor()
      const end = await page.locator('#hud').innerText()
      assert.notEqual(end, hud)
      const pieces = []
      for (let from = 0; from < info.size; from += 1024 * 1024) {
        const base64 = await page.evaluate(
          (from) =>
            new Promise((resolve, reject) => {
              const reader = new FileReader()
              reader.onload = () => resolve(reader.result.split(',')[1])
              reader.onerror = () => reject(reader.error)
              reader.readAsDataURL(window.walkFile.slice(from, from + 1024 * 1024))
            }),
          from,
        )
        pieces.push(Buffer.from(base64, 'base64'))
      }
      const bytes = Buffer.concat(pieces)
      assert.equal(bytes.length, info.size)
      await writeFile(join(out, id + '.webm'), bytes)
      return {
        hud,
        end,
        elapsed,
        audio,
        appSha256,
        ...info,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      }
    },
  )
  const video = join(out, id + '.webm')
  const probe = JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height,codec_name:packet=pts_time',
      '-of',
      'json',
      video,
    ]),
  )
  const pts = probe.packets.map((p) => Number(p.pts_time))
  const duration = pts.at(-1) - pts[0]
  assert.ok(duration >= seconds * 0.9 && pts.length >= seconds * 12)
  const ms = pts
    .slice(1)
    .map((t, i) => (t - pts[i]) * 1000)
    .sort((a, b) => a - b)
  assert.ok(ms.every((t) => t > 0))
  const timing = Object.fromEntries(
    [0.5, 0.95, 0.99, 1].map((p) => [
      'p' + Math.round(p * 100),
      Math.round(ms[Math.ceil(p * ms.length) - 1]),
    ]),
  )
  Object.assign(timing, {
    min: Math.round(ms[0]),
    under17ms: ms.filter((d) => Math.round(d) < 17).length,
    under10ms: ms.filter((d) => Math.round(d) < 10).length,
  })
  if (sound) {
    const [audio] = JSON.parse(
      execFileSync('ffprobe', [
        '-v',
        'error',
        '-select_streams',
        'a:0',
        '-show_entries',
        'stream=channels,codec_name,sample_rate',
        '-of',
        'json',
        video,
      ]),
    ).streams
    assert.equal(audio.codec_name, 'opus')
    assert.equal(audio.channels, 2)
    const pcm = execFileSync(
      'ffmpeg',
      ['-v', 'error', '-i', video, '-vn', '-ar', '12000', '-f', 'f32le', '-'],
      { maxBuffer: 4 * 1024 * 1024 },
    )
    const samples = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4)
    let power = 0,
      peak = 0
    for (const x of samples) {
      power += x * x
      peak = Math.max(peak, Math.abs(x))
    }
    const rms = Math.sqrt(power / samples.length)
    const length = samples.length / 24000
    assert.ok(rms > 0.001 && rms < 0.25 && peak < 1 && Math.abs(length - duration) < 0.7)
    Object.assign(stream.audio, { ...audio, rms, peak, length })
  }
  const track = probe.streams[0]
  assert.deepEqual([track.width, track.height], [width, height])
  const captures = []
  for (const ratio of [0.05, 0.5, 0.95]) {
    const image = execFileSync(
      'ffmpeg',
      [
        '-loglevel',
        'error',
        '-i',
        video,
        '-ss',
        String(duration * ratio),
        '-frames:v',
        '1',
        '-c:v',
        'png',
        '-f',
        'image2pipe',
        '-',
      ],
      { maxBuffer: 16 * 1024 * 1024 },
    )
    await writeFile(join(out, id + '-' + ratio + '.png'), image)
    captures.push(image)
  }
  const diffs = captures.slice(1).map((p, i) => measureRGB(captures[i], p))
  assert.ok(diffs.every((d) => d.sigma > 12 && d.mean > 3))
  results[id] = { ...track, ...stream, duration, frames: pts.length, timing, diffs }
  console.log(
    id,
    track.codec_name,
    pts.length,
    duration,
    diffs.map((d) => d.mean.toFixed(2)),
  )
}
await writeFile(join(out, 'results.json'), JSON.stringify(results, null, 2) + '\n')
