// Offline build. Keep the physical two-metre footprint of the source.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
const out = 'examples/studio/assets/alpine/gravel/'
await mkdir(out, { recursive: true })
const hashes = {
  diff: '2f876d021171bbcaf8e2667c9a72fd1541dc9068e29b1a33a73a97d1d3d945e3',
  nor_gl: '7d3f9cf1987507e8e198c67d3a94e010633b842c861af01a8ba218984e6accec',
  arm: '6d6ac9048bd1fce66180395d8eb2df3456c8a429571f596ef72383a3ee766e56',
  disp: '6ce053e9bffaea9af5b141c3e32d50ee5381cc01a4377bd07237af951d19a60b',
}
const packed = new PNG({ width: 1024, height: 1024 })
const credits = [
  'Poly Haven · Gravel Stones · Amal Kumar · CC0 1.0',
  'https://polyhaven.com/a/gravel_stones',
  'https://polyhaven.com/license',
  '2 m · 4096² diffuse and normal · 1024² AO, roughness, displacement',
  'Source SHA-256',
]
for (const [channel, hash] of Object.entries(hashes)) {
  const url =
    'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/4k/gravel_stones/gravel_stones_' +
    channel +
    '_4k.jpg'
  const cache = process.env.GRAVEL_CACHE
  const input = cache
    ? await readFile(cache + '/' + channel + '.jpg')
    : execFileSync('curl', ['-fLsS', '--retry', '2', url], { maxBuffer: 32 * 1024 * 1024 })
  assert.equal(createHash('sha256').update(input).digest('hex'), hash)
  credits.push(hash + ' ' + url)
  const convert = (...args) =>
    execFileSync('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-frames:v', '1', ...args, 'pipe:1'], {
      input,
      maxBuffer: 32 * 1024 * 1024,
    })
  if (channel === 'diff' || channel === 'nor_gl') {
    await writeFile(
      out + channel + '.jpg',
      convert('-pix_fmt', 'yuvj444p', '-c:v', 'mjpeg', '-q:v', '2', '-f', 'image2pipe'),
    )
  } else {
    const rgb = convert('-vf', 'scale=1024:1024:flags=area', '-pix_fmt', 'rgb24', '-f', 'rawvideo')
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
      if (channel === 'arm') {
        packed.data[j] = rgb[i]
        packed.data[j + 1] = rgb[i + 1]
        packed.data[j + 3] = 255
      } else packed.data[j + 2] = rgb[i]
    }
  }
}
await writeFile(out + 'surface.png', PNG.sync.write(packed, { colorType: 2 }))
await writeFile(out + 'NOTICE.txt', credits.join('\n') + '\n')
