// Add the Player's terrain-aware field recordings to a verified silent
// reel. Only audio is encoded. Hash the compressed video packets before
// and after muxing so this path cannot silently replace or regrade an image.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { join, basename } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { browserTest } from './browser.mjs'

const root = process.env.REEL_ROOT ?? 'artifacts'
const detail = process.env.DETAIL_ROOT ?? 'artifacts/alpine-detail'
const out = process.env.OUT ?? 'artifacts/alpine-sound'
await mkdir(out, { recursive: true })
const read = async (name) => JSON.parse(await readFile(name, 'utf8'))
const original = await read(join(root, 'alpine-reel', 'results.json'))
const motion = await read(join(detail, 'motion.json'))
const rate = 48000
assert.equal(original.count, 1440)
assert.equal(motion.preview, false)
assert.equal(motion.count, 288)
const jobs = [
  {
    name: 'Alpine',
    file: join(root, 'everlight-engine-' + original.version + '-alpine.mp4'),
    sha: original.sha256,
    fps: original.fps,
    count: original.count,
    shots: original.shots,
  },
  {
    name: 'Underleaf',
    file: join(detail, 'compare.mp4'),
    sha: motion.streams.compare.sha256,
    count: motion.count,
    fps: motion.fps,
    shots: [
      {
        id: motion.id,
        first: 0,
        last: motion.count - 1,
        poses: motion.versions.hybrid.frames.map((f) => f.pose),
      },
    ],
  },
]
if (process.env.ASCENT_ROOT) {
  const lift = await read(join(process.env.ASCENT_ROOT, 'motion.json'))
  assert.equal(lift.preview, false)
  assert.equal(lift.count, 720)
  jobs.push({
    name: 'Ascent',
    file: join(process.env.ASCENT_ROOT, 'compare.mp4'),
    sha: lift.streams.compare.sha256,
    count: lift.count,
    fps: lift.fps,
    shots: [
      {
        id: lift.id,
        first: 0,
        last: lift.count - 1,
        poses: lift.versions.hybrid.frames.map((f) => f.pose),
      },
    ],
  })
}
const sha = (data) => createHash('sha256').update(data).digest('hex')
const videoHash = (file) =>
  execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-map', '0:v:0', '-c:v', 'copy', '-f', 'hash', '-hash', 'sha256', '-'],
    { encoding: 'utf8' },
  )
    .trim()
    .split('=')[1]
const report = {
  rate,
  tracks: [],
  soundSources: await read('examples/studio/assets/field-audio/sources.json'),
}
await copyFile('examples/studio/assets/field-audio/NOTICE.txt', join(out, 'NOTICE.txt'))
await browserTest(async (browser, url) => {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url + '/examples/studio/tests/bench.html')
  for (const job of jobs) {
    assert.equal(sha(await readFile(job.file)), job.sha)
    const clip = await page.evaluate(
      async ({ shots, fps, count, rate }) => {
        const { parseWorld, cameraAt, surfaceAt, terrainProbe } =
          await import('/packages/engine/src/index.ts')
        const { catalog } = await import('/examples/studio/host/catalog.ts')
        const { generate } = await import('/src/host/worker.ts')
        const { makeAmbience } = await import('/examples/studio/player/ambience.ts')
        const { soundField } = await import('/examples/studio/player/sound-field.ts')
        const ctx = new OfflineAudioContext(2, (rate * count) / fps, rate)
        let start = 0
        const paths = []
        for (const { id, first, last, poses } of shots) {
          const world = parseWorld(catalog[id + '.json'])
          const { terrain } = await generate(world, new AbortController().signal)
          const ground = {
            bed: (x, z) => surfaceAt(terrain, x, z),
            probe: (x, z) => terrainProbe(terrain, x, z),
          }
          const graph = await makeAmbience(ctx, !!world.water)
          const range = last - first + 1,
            length = range / fps
          const poseAt = (i) => (poses ? poses[i] : cameraAt(world.camera, (first + i) / fps))
          const levels = []
          for (let i = 0; i < range; i++) {
            const shotTime = (first + i) / fps
            const sample = soundField(world, ground, poseAt(i), shotTime)
            if (!i) graph.start(sample, start)
            else graph.update(sample, start + i / fps)
            levels.push(sample)
          }
          const bounds = (k) => [
            Math.min(...levels.map((s) => s[k])),
            Math.max(...levels.map((s) => s[k])),
          ]
          paths.push({
            id,
            start,
            length,
            from: poseAt(0).eye,
            to: poseAt(range - 1).eye,
            wind: bounds('wind'),
            river: bounds('water'),
            pan: bounds('pan'),
          })
          graph.fade(start + length - 0.54, 0.54)
          start += length
        }
        const mix = await ctx.startRendering()
        const a = mix.getChannelData(0),
          b = mix.getChannelData(1)
        const samples = new Float32Array(2 * mix.length)
        let peak = 0,
          total = 0
        for (let j = 0; j < mix.length; j++) {
          samples[j * 2] = a[j]
          samples[j * 2 + 1] = b[j]
          peak = Math.max(peak, Math.abs(a[j]), Math.abs(b[j]))
          total += a[j] * a[j] + b[j] * b[j]
        }
        window.fieldPcm = new Blob([samples])
        return {
          paths,
          peak,
          rms: Math.sqrt(total / samples.length),
          bytes: samples.byteLength,
          duration: mix.duration,
        }
      },
      { shots: job.shots, fps: job.fps, count: job.count, rate },
    )
    assert.deepEqual(errors, [])
    assert.equal(clip.duration, job.count / job.fps)
    assert.ok(clip.peak < 1 && clip.rms > 0.002)
    for (const [i, path] of clip.paths.entries()) {
      const shot = job.shots[i]
      assert.deepEqual(path.from, shot.start ?? shot.poses[0].eye)
      assert.deepEqual(path.to, shot.end ?? shot.poses.at(-1).eye)
      assert.ok(path.wind[1] > path.wind[0])
      if (path.id === '08-romsdalen') assert.ok(path.river[1] > 0.01 && path.river[0] < path.river[1])
      else assert.deepEqual(path.river, [0, 0])
    }
    const pieces = []
    for (let from = 0; from < clip.bytes; from += 1024 * 1024) {
      const encoded = await page.evaluate(
        (offset) =>
          new Promise((resolve, reject) => {
            const file = new FileReader()
            file.onload = () => resolve(file.result.split(',')[1])
            file.onerror = () => reject(file.error)
            file.readAsDataURL(window.fieldPcm.slice(offset, offset + 1024 * 1024))
          }),
        from,
      )
      pieces.push(Buffer.from(encoded, 'base64'))
    }
    const pcm = Buffer.concat(pieces)
    assert.equal(pcm.length, clip.bytes)
    const target = join(out, job.name + '.mp4')
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-v',
        'error',
        '-xerror',
        '-i',
        job.file,
        '-f',
        'f32le',
        '-ar',
        String(rate),
        '-ac',
        '2',
        '-i',
        'pipe:0',
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '256k',
        '-movflags',
        '+faststart',
        '-metadata',
        'comment=Ambient field recordings by J. Job, National Park Service, Rocky Mountain National Park. Rendered with Everlight Engine.',
        target,
      ],
      { input: pcm },
    )
    const before = videoHash(job.file),
      after = videoHash(target)
    assert.equal(after, before)
    const info = JSON.parse(
      execFileSync('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'stream=width,height,codec_name,nb_frames,duration,sample_rate,channels',
        '-of',
        'json',
        target,
      ]),
    )
    const [video, audio] = info.streams
    assert.equal(+video.nb_frames, job.count)
    assert.equal(video.codec_name, 'h264')
    assert.equal(+video.duration, clip.duration)
    assert.equal(audio.codec_name, 'aac')
    assert.ok(Math.abs(+audio.duration - clip.duration) < 0.024)
    assert.equal(+audio.sample_rate, rate)
    assert.equal(audio.channels, 2)
    report.tracks.push({
      ...clip,
      file: basename(target),
      sha256: sha(await readFile(target)),
      input: job.sha,
      pcm: sha(pcm),
      videoBefore: before,
      videoAfter: after,
      ...info,
    })
    console.log(
      'PASS',
      target,
      video.nb_frames,
      'untouched frames',
      clip.duration,
      's · peak',
      clip.peak,
      'RMS',
      clip.rms,
    )
    await writeFile(join(out, 'mix.json'), JSON.stringify(report, null, 2) + '\n')
  }
})
