// Offline only. Each 1024-row strip becomes one independent, wrapping array slice.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const sources = JSON.parse(await readFile('examples/studio/assets/tundra/sources.json', 'utf8'))
const root = 'examples/studio/assets/alpine/bank/'
const side = 1024
const order = ['stone', 'shingle', 'sand', 'lichen']
const planes = { color: [], normal: [], properties: [] }
const ffmpeg = (input, args) =>
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], {
    input,
    maxBuffer: 16 * 1024 * 1024,
  })
async function decode(key, channel) {
  const { url, sha256 } = sources[key].files[channel]
  const bytes = process.env.SURFACE_CACHE
    ? await readFile(process.env.SURFACE_CACHE + '/' + key + '-' + channel + '.jpg')
    : execFileSync('curl', ['-fsSL', '--retry', '2', url], { maxBuffer: 4 * 1024 * 1024 })
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, url)
  const rgb = ffmpeg(bytes, [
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
  assert.equal(rgb.length, side * side * 3)
  return rgb
}
await mkdir(root, { recursive: true })
const notice = [
  'Poly Haven · CC0 1.0 · https://polyhaven.com/license',
  'Source maps, authors and SHA-256 in examples/studio/assets/tundra/sources.json. See examples/studio/scripts/bake-materials.mjs.',
  'RGB diffuse (sRGB), OpenGL normal, linear properties (AO, roughness, displacement).',
]
for (const key of order) {
  const { id, metres, author } = sources[key]
  const arm = await decode(key, 'arm')
  const height = await decode(key, 'disp')
  for (let i = 0; i < arm.length; i += 3) arm[i + 2] = height[i]
  planes.properties.push(arm)
  planes.color.push(await decode(key, 'Diffuse'))
  planes.normal.push(await decode(key, 'nor_gl'))
  notice.push(key + ' · ' + metres + ' m · ' + author + ' · https://polyhaven.com/a/' + id)
}
for (const [file, tiles] of Object.entries(planes)) {
  const data = ffmpeg(Buffer.concat(tiles), [
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    '-s',
    side + 'x' + side * order.length,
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
  await writeFile(root + file + '.jpg', data)
  console.log(file, data.length)
}
await writeFile(root + 'NOTICE.txt', notice.join('\n') + '\n')
