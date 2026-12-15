import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { json, sha } from '../sequence/store.mjs'
import { measureRGB } from '../../tests/pixels.mjs'
import { base, root, modes, highlands } from './plan.mjs'

const data = JSON.parse(await readFile(join(root, 'captures.json'), 'utf8'))
assert.equal(data.base, base)
const round = (n, d = 2) => +n.toFixed(d)
// Sample opaque display RGB on a regular grid. These describe tonal
// spread and edges, not perceptual quality or correctness of the sun.
function distribution(bytes) {
  const { width, height, data } = PNG.sync.read(bytes)
  const dx = Math.max(1, Math.floor(width / 160)),
    dy = Math.max(1, Math.floor(height / 90))
  const cols = Math.floor(width / dx),
    rows = Math.floor(height / dy)
  const freq = new Map(),
    luma = []
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = (j * dy * width + i * dx) * 4,
        r = data[k],
        g = data[k + 1],
        b = data[k + 2]
      const bin = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4)
      freq.set(bin, (freq.get(bin) ?? 0) + 1)
      luma.push(0.2126 * r + 0.7152 * g + 0.0722 * b)
    }
  const ratios = [...freq.values()].map((n) => n / luma.length)
  let edges = 0
  for (let j = 1; j < rows; j++)
    for (let i = 1; i < cols; i++) {
      const k = (j - 1) * cols + i - 1
      if (Math.max(Math.abs(luma[k] - luma[k + 1]), Math.abs(luma[k] - luma[k + cols])) > 12) edges++
    }
  luma.sort((a, b) => a - b)
  const percentile = (f) => luma[Math.floor(f * luma.length)]
  return {
    edgeDensity: round(edges / ((cols - 1) * (rows - 1)), 3),
    colorEntropyBits: round(ratios.reduce((total, p) => total - p * Math.log2(p), 0)),
    dominantColorShare: round(Math.max(...ratios), 3),
    luminance: {
      p5: round(percentile(0.05), 1),
      p95: round(percentile(0.95), 1),
      contrast: round(percentile(0.95) - percentile(0.05), 1),
    },
  }
}
const { records } = data
for (const row of records) {
  const read = (id) => readFile(join(root, 'images', row.images[id].file))
  const current = await read('live')
  for (const [k, image] of Object.entries(row.images)) {
    const bytes = await read(k)
    assert.equal(sha(bytes), image.sha256)
    assert.equal(bytes.readUInt32BE(16), data.width)
    assert.equal(bytes.readUInt32BE(20), data.height)
    const { mean, p99, max, sigma } = measureRGB(current, bytes)
    assert.ok(sigma > 8, row.key + ' · ' + sigma)
    image.delta = { mean: round(mean, 3), p99, max }
    if (['before', 'live', 'path'].includes(k)) image.distribution = distribution(bytes)
  }
  const { mean, p99, max } = measureRGB(await read(highlands ? 'before' : 'legacy'), await read('relit'))
  row.lightDelta = { mean: round(mean, 3), p99, max }
  console.log(
    row.key,
    row.images.before.delta.mean,
    row.images.path?.delta.mean ?? '–',
    row.lightDelta.mean,
  )
}
// Only link a reel from the same renderer + local data. Old output files
// can remain in this directory between runs without leaking into a review.
let movie = false
if (process.env.REEL) {
  const report = JSON.parse(await readFile(join(process.env.REEL, 'report.json'), 'utf8'))
  assert.equal(report.engine, data.engine, '영상과 검토 화면의 엔진 또는 에셋이 다릅니다.')
  const bytes = await readFile(join(process.env.REEL, 'film.mp4'))
  const hash = sha(bytes)
  assert.equal(hash, report.mp4.sha256, '영상 파일이 보고서와 다릅니다.')
  movie = { frames: report.frames, sha256: hash }
  if (highlands) {
    const { cameraAt, fps } = await import('astra-engine/core')
    assert.equal(report.hashes.length, report.frames)
    assert.equal(new Set(report.hashes).size, report.frames)
    assert.equal(Number(report.mp4.stream.nb_read_frames), report.frames)
    assert.equal(report.mp4.stream.avg_frame_rate, fps + '/1')
    movie.takes = {}
    await mkdir(join(root, 'shots'), { recursive: true })
    let at = 0
    for (const { id, doc, start, count } of report.sequence) {
      const row = data.records.find((r) => r.key === id)
      assert.ok(row && !Object.hasOwn(movie.takes, id), id)
      assert.equal(start, at)
      at += count
      const source = await readFile(join('worlds', row.file + '.json'))
      assert.equal(sha(source), row.worldSHA256)
      const world = JSON.parse(source)
      const raw = await readFile(join(process.env.REEL, id + '.json'))
      assert.equal(sha(raw), doc)
      const take = JSON.parse(raw)
      // The editable take changes only the camera and the preview scale.
      delete world.bookmarks
      world.render.resolution = 1
      world.camera = take.camera
      assert.deepEqual(take, world)
      assert.equal(take.camera.at(-1).at * fps, count)
      const mid = cameraAt(take.camera, count / (2 * fps))
      for (const key of ['eye', 'target', 'fov']) assert.deepEqual(mid[key], row.shot[key], id)
      const file = 'shots/' + id + '.json'
      await writeFile(join(root, file), raw)
      movie.takes[id] = { start: start / fps, duration: count / fps, file, sha256: doc }
    }
    assert.equal(at, report.frames)
  }
  await writeFile(join(root, 'film.mp4'), bytes)
}
const review = { ...data, modes, movie, highlands }
await writeFile(join(root, 'measurements.json'), json(review))
const script = JSON.stringify(review).replaceAll('<', '\\u003c')
await writeFile(join(root, 'data.js'), 'window.series=' + script + '\n')
for (const name of ['review.css', 'review.js'])
  await copyFile(new URL(name, import.meta.url), join(root, name))
let page = await readFile(new URL('index.html', import.meta.url), 'utf8')
if (highlands)
  page = page
    .replaceAll('사막의 빛', '산맥의 표면')
    .replace('<body>', '<body class="highlands">')
    .replace(
      /<!-- control-method -->[\s\S]*?<!-- \/control-method -->/,
      `<p>변경 전은 ${base.slice(0, 7)} 버전에서 같은 카메라와 노출로 촬영했습니다. 현재 버전의 스캔을 껐을 때와 PNG 해시도 일치합니다. ‘태양 반대편’에서는 방위각만 180° 바꿨습니다.</p>
     <p><strong>조명만 적용</strong>은 기존 지형에 새 조명을 씁니다. <strong>기본 지표와 바위</strong>는 지표와 원래의 바위 배치에 스캔을 입힙니다. <strong>실시간</strong>은 노두와 그 아래 낙석, 발치 자갈을 더합니다.</p>`,
    )
await writeFile(join(root, 'index.html'), page)
console.log(join(root, 'index.html'))
