// Capture the guided camera at deterministic times, after normal GPU rendering.
// Run with PREVIEW=1 for a proof sheet sequence without encoding a full reel.
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { writeFile, mkdtemp, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import assert from 'node:assert/strict'
const dir = await mkdtemp(join(tmpdir(), 'meridian-shots-'))
console.log(dir)
const output = process.argv[2] ?? 'dist/meridian.mp4'
const preview = Boolean(process.env.PREVIEW)
const fps = preview ? 1 : 24
const server = await createServer({
  configFile: 'examples/studio/vite.config.ts',
  server: { host: '127.0.0.1', port: 5284, strictPort: true, hmr: false },
})
await server.listen()
let browser, encoder
try {
  browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
  const width = preview ? 960 : 1920
  const p = await browser.newPage({ viewport: { width, height: (9 * width) / 16 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text())
  })
  await p.goto('http://127.0.0.1:5284/examples/studio/meridian.html?qa&clean&reel&fps=' + fps)
  const duration = await p.evaluate(
    async () => (await import('/examples/studio/meridian/tour.ts')).tourSeconds,
  )
  if (!preview) {
    const pcm = await p.evaluate(async (seconds) => {
      const [{ Soundscape, listeningPoint }, { tourPose }, { stations, gates }] = await Promise.all([
        import('/examples/studio/meridian/audio.ts'),
        import('/examples/studio/meridian/tour.ts'),
        import('/examples/studio/meridian/world.ts'),
      ])
      const sources = stations.concat(gates)
      const c = new OfflineAudioContext(2, seconds * 48000, 48000)
      const s = new Soundscape(c)
      s.master.gain.setValueAtTime(0, 0)
      s.master.gain.linearRampToValueAtTime(0.48, 0.45)
      s.master.gain.setValueAtTime(0.48, seconds - 1.25)
      s.master.gain.linearRampToValueAtTime(0, seconds)
      for (let j = 0; j < seconds * 48; j++) {
        const t = j / 48
        const [x, , z, yaw] = tourPose(t)
        const { near, pan } = listeningPoint(x, z, Math.sin(yaw), Math.cos(yaw), sources)
        s.update(t, near, pan, t)
      }
      const result = await c.startRendering()
      const samples = new Int16Array(result.length * 2)
      for (let j = 0; j < 2; j++) {
        const channel = result.getChannelData(j)
        for (let i = 0; i < channel.length; i++)
          samples[2 * i + j] = Math.round(32767 * Math.min(1, Math.max(-1, channel[i])))
      }
      const bytes = new Uint8Array(samples.buffer)
      const chunks = []
      for (let i = 0; i < bytes.length; i += 24576)
        chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))))
      return chunks.join('')
    }, duration)
    const path = join(dir, 'sound.s16le')
    const audio = Buffer.from(pcm, 'base64')
    assert.equal(audio.length, 4 * 48000 * duration)
    assert(audio.some((sample) => sample !== 0))
    await writeFile(path, audio)
    await mkdir(dirname(output), { recursive: true })
    encoder = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'image2pipe',
        '-vcodec',
        'mjpeg',
        '-framerate',
        String(fps),
        '-i',
        'pipe:0',
        '-f',
        's16le',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-i',
        path,
        '-vf',
        'scale=in_range=full:out_range=tv:out_color_matrix=bt709',
        '-c:v',
        'libx264',
        '-crf',
        '16',
        '-preset',
        'fast',
        '-pix_fmt',
        'yuv420p',
        '-color_primaries',
        'bt709',
        '-color_trc',
        'bt709',
        '-colorspace',
        'bt709',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        output,
      ],
      { stdio: ['pipe', 'ignore', 'inherit'] },
    )
  }
  const finish = encoder && once(encoder, 'exit')
  for (let i = 0; i < duration * fps; i++) {
    if (i) await p.keyboard.press('Period')
    await p.waitForFunction(
      (frame) =>
        Number(JSON.parse(document.querySelector('canvas').dataset.state || '{}').frames) === frame,
      16 + i,
      { timeout: 15000 },
    )
    assert.deepEqual(errors, [])
    const shot = await p.screenshot({ type: 'jpeg', quality: 97 })
    if (preview || !(i % fps))
      await writeFile(join(dir, 'shot-' + String(i / fps).padStart(2, '0') + '.jpg'), shot)
    if (encoder && !encoder.stdin.write(shot)) await once(encoder.stdin, 'drain')
    if (!(i % (5 * fps))) console.log(i / fps, 's', shot.length, 'bytes')
  }
  if (encoder) {
    encoder.stdin.end()
    const [code] = await finish
    assert.equal(code, 0)
    console.log(output)
  }
} finally {
  encoder?.stdin.end()
  await browser?.close()
  await server.close()
}
