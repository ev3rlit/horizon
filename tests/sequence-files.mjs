// File recovery and FFmpeg checks with a known image sequence. No GPU.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { PNG } from 'pngjs'
import { checkTools, encode } from '../scripts/sequence/encode.mjs'
import { exclusive, inspect, number, openJob, sha } from '../scripts/sequence/store.mjs'

const root = await mkdtemp(join(tmpdir(), 'everlight-sequence-'))
const dir = join(root, '구름 사이')
const world = await readFile('examples/studio/worlds/00-rime.json', 'utf8')
const host = { device: { name: 'fixture' }, chromium: 'test' }
const settings = { fps: 24, start: 37, end: 45, stride: 1, width: 96, height: 40 }
const frame = (i) => join(dir, 'frames', number(i) + '.png')
const receipt = (i) => join(dir, 'checks', number(i) + '.json')
function image(index) {
  const { width, height } = settings
  const png = new PNG({ width, height })
  for (let j = 0; j < png.data.length; j += 4) {
    png.data[j] = png.data[j + 1] = png.data[j + 2] = (index - 37) * 31 + 12
    png.data[j + 3] = 255
  }
  return PNG.sync.write(png)
}
try {
  await exclusive(dir, false, async () => {
    const job = await openJob(dir, world, settings, false)
    await assert.rejects(
      exclusive(dir, true, async () => {}),
      /다른 작업/,
    )
    await assert.rejects(job.accept(37, image(37)), /장치/)
    await job.identify(host)
    await assert.rejects(job.identify({ ...host, chromium: 'other' }), /장치/)
    assert.throws(() => inspect(image(37), 97, 40), /해상도/)
    const bad = image(37)
    assert.throws(() => inspect(bad.subarray(0, 28), 96, 40))
    const first = await job.accept(37, image(37))
    assert.deepEqual(first, await job.previous(37))
    // Simulate interruption after publishing a PNG, before the receipt.
    await writeFile(frame(38), image(38), { flag: 'wx' })
  })
  await assert.rejects(
    exclusive(dir, false, async () => {}),
    /빈 폴더/,
  )
  await exclusive(dir, true, async () => {
    await assert.rejects(openJob(dir, world + ' ', settings, true), /바뀌/)
    await assert.rejects(openJob(dir, world, { ...settings, start: 36 }, true), /바뀌/)
    const job = await openJob(dir, world, settings, true)
    await job.identify(host)
    assert.equal(await job.previous(38), undefined)
    await writeFile(frame(37), image(39))
    await assert.rejects(job.previous(37), /손상/)
    assert.equal(await job.previous(37, true), undefined)
    for (let i = settings.start; i < settings.end; i++) {
      assert.equal(await job.previous(i), undefined)
      const done = await job.accept(i, image(i))
      assert.equal(done.sha256, sha(image(i)))
      assert.deepEqual(await job.previous(i), done)
    }
    await writeFile(receipt(39), '{')
    await assert.rejects(job.previous(39), SyntaxError)
    assert.equal(await job.previous(39, true), undefined)
    await job.accept(39, image(39))
    const recovered = (await readdir(dir)).filter((s) => s.startsWith('recovered-'))
    assert.equal(recovered.length, 3)
    const invalid = (await Promise.all(recovered.map((s) => readdir(join(dir, s))))).flat()
    assert.deepEqual(invalid.sort(), [
      '000037.json',
      '000037.png',
      '000038.png',
      '000039.json',
      '000039.png',
    ])
    await assert.rejects(encode(dir, { ...settings, stride: 2 }, 'test'), /연속/)
    const result = await encode(dir, settings, checkTools())
    for (const proxy of [
      [48, 40],
      [24, 10.5],
      [12, 5],
      [192, 80],
      [0, 0],
    ]) {
      await assert.rejects(encode(dir, settings, 'test', { proxy }), /종횡비/)
    }
    const destination = join(dir, '검토본.mp4')
    const small = await encode(dir, settings, checkTools(), { proxy: [48, 20], destination })
    assert.equal(sha(await readFile(destination)), small.sha256)
    assert.deepEqual(
      [small.stream.width, small.stream.height, small.stream.nb_read_frames],
      [48, 20, '8'],
    )
    assert.equal(sha(await readFile(join(dir, 'sequence.mp4'))), result.sha256)
    const raw = execFileSync(
      'ffmpeg',
      [
        '-loglevel',
        'error',
        '-i',
        'sequence.mp4',
        '-vf',
        'scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=gray',
        '-pix_fmt',
        'gray',
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      { cwd: dir },
    )
    const n = settings.width * settings.height
    assert.equal(raw.length, 8 * n)
    for (let i = 0; i < 8; i++)
      assert.ok(Math.abs(raw[i * n] - (i * 31 + 12)) <= 2, 'frame order at ' + i + ' ' + raw[i * n])
    console.log('File recovery and 8-frame MP4 order at nonzero start passed')
  })
} finally {
  await rm(root, { recursive: true, force: true })
}
