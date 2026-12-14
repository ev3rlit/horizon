// Offline authoring. The runtime never opens source URLs or decodes source channels.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const desert = process.argv.includes('--desert')
const root = desert ? 'assets/desert/' : 'assets/tundra/'
const ffmpeg = (input, args) =>
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], {
    input,
    maxBuffer: 12 * 1024 * 1024,
  })
const manifest = JSON.parse(await readFile(root + 'sources.json', 'utf8'))
const cache = process.env.SURFACE_CACHE
const userAgent = 'AstraTerrainStudy/0.1 (https://github.com/ev3rlit/horizon)'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const convert = (input, args) => execFileSync('magick', args, { input, maxBuffer: 12 * 1024 * 1024 })
async function source({ id, side, files }, channel) {
  const { url, sha256 } = files[channel]
  let bytes
  if (cache)
    bytes = await readFile(cache + '/' + id + (channel === 'Diffuse' ? '' : '-' + channel) + '.jpg')
  else {
    const response = await fetch(url, { headers: { 'User-Agent': userAgent } })
    if (!response.ok) throw Error(url + ' HTTP ' + response.status)
    bytes = Buffer.from(await response.arrayBuffer())
  }
  assert.equal(hash(bytes), sha256, url)
  if (desert) {
    const pixels = ffmpeg(bytes, [
      '-i',
      'pipe:0',
      '-frames:v',
      '1',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      'pipe:1',
    ])
    assert.equal(pixels.length, side * side * 3, url)
    return pixels
  }
  return convert(bytes, ['jpg:-', '-strip', '-resize', side + 'x' + side, '-depth', '8', 'RGB:-'])
}
const credits = [
  desert ? 'Astra Engine · 사막 표면 자료' : 'Astra Engine · 툰드라 표면 자료',
  'Poly Haven · CC0 1.0 · https://polyhaven.com/license',
  'https://creativecommons.org/publicdomain/zero/1.0/',
  'Diffuse, OpenGL Normal, ARM 원본 1k JPEG를 가공했습니다.',
  '앱에는 기울기와 명암을 한 장으로 묶은 결과가 포함됩니다. 원본의 SHA-256은 ' +
    root +
    'sources.json에 기록했습니다.',
]
for (const [name, entry] of Object.entries(manifest)) {
  const { id, author, metres, side } = entry
  const diffuse = await source(entry, 'Diffuse')
  const normal = await source(entry, 'nor_gl')
  const arm = await source(entry, 'arm')
  const count = side * side
  const packed = Buffer.alloc(count * 3)
  const tone = new Float32Array(count)
  let x = 0,
    y = 0,
    mean = 0
  for (let i = 0; i < count; i++) {
    const k = i * 3
    x += normal[k]
    y += normal[k + 1]
    // Encode a *relative* value in the blue channel, in square-root space.
    // Local occlusion is folded into albedo to avoid a separate sampler.
    const luma = 0.21 * diffuse[k] + 0.72 * diffuse[k + 1] + 0.07 * diffuse[k + 2]
    tone[i] = luma ** 0.86 * Math.sqrt(arm[k] / 255)
    mean += tone[i]
  }
  const byte = (v) => Math.min(255, Math.max(0, Math.round(v)))
  for (let i = 0; i < count; i++) {
    const k = i * 3
    packed[k] = byte(127.5 + normal[k] - x / count)
    packed[k + 1] = byte(127.5 + normal[k + 1] - y / count)
    packed[k + 2] = byte((119 * tone[i]) / (mean / count))
  }
  const jpg = desert
    ? ffmpeg(packed, [
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        side + 'x' + side,
        '-i',
        'pipe:0',
        '-frames:v',
        '1',
        '-pix_fmt',
        'yuvj444p',
        '-c:v',
        'mjpeg',
        '-q:v',
        '2',
        '-f',
        'image2pipe',
        'pipe:1',
      ])
    : convert(packed, [
        '-size',
        side + 'x' + side,
        '-depth',
        '8',
        'RGB:-',
        '-sampling-factor',
        '4:4:4',
        '-quality',
        '94',
        'jpg:-',
      ])
  await writeFile(root + name + '.jpg', jpg)
  console.log({ name, bytes: jpg.byteLength, sha256: hash(jpg) })
  credits.push(
    '',
    name + '.jpg · ' + id + ' · ' + author + ' · 원본 폭 ' + metres + ' m',
    'https://polyhaven.com/a/' + id,
  )
}
if (!desert)
  credits.push(
    '',
    'Astra Engine · 절차적으로 생성한 표면 자료',
    'fluting.jpg · scripts/fluting.mjs · 암벽의 골, 균열과 퇴적층',
    'talus.jpg · scripts/talus.mjs · 돌무더기, 기울기와 틈새 차폐',
  )
await writeFile(root + 'NOTICE.txt', credits.join('\n') + '\n')
