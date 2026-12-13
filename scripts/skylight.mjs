// Offline radiometric lookup compiler. Rebuild with ImageMagick 7.
// Only sky-only HDR panoramas with pinned digests enter this process.
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import { FloatType } from 'three'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { basename, join } from 'node:path'
const folder = 'assets/sky'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const profiles = JSON.parse(await readFile(join(folder, 'sources.json'), 'utf8'))
const credits = [
  'Astra Engine · 상층운의 상대 복사휘도',
  'Poly Haven · Pure Skies · CC0 1.0 · https://polyhaven.com/license',
  'https://creativecommons.org/publicdomain/zero/1.0/',
  '원본 HDR의 상반구에서 태양 방향을 맞추고 중앙 밝기로 정규화했습니다. 앱은 제곱근으로 압축한 상대 RGB와 각도 정보만 사용합니다.',
  '원본과 변환 결과의 SHA-256은 assets/sky/sources.json에 기록했습니다.',
]
for (const [name, source] of Object.entries(profiles)) {
  const { url, id, authors } = source
  let bytes
  if (process.env.SKY_CACHE) bytes = await readFile(join(process.env.SKY_CACHE, basename(url)))
  else {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'AstraTerrainStudy/0.2 (https://github.com/ev3rlit/horizon)' },
    })
    if (!response.ok) throw new Error(url + ' HTTP ' + response.status)
    bytes = Buffer.from(await response.arrayBuffer())
  }
  assert.equal(hash(bytes), source.sha256, url)
  const {
    data,
    width: w,
    height: h,
  } = new HDRLoader()
    .setDataType(FloatType)
    .parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  assert.equal(w, h * 2)
  assert.equal(w, source.width)
  const luminance = []
  let peak = -1,
    u,
    v
  // Measure a robust middle value in the sky above the haze line.
  // Use the same normalisation for R, G and B to preserve chromaticity.
  for (let y = 0; y < h / 2; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const light = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
      if (light > peak) {
        peak = light
        u = x
        v = y
      }
      if ((x | y) % 4 === 0 && y > h * 0.136 && y < h * 0.474) luminance.push(light)
    }
  const sine = Math.sin((0.5 - (v + 0.5) / h) * Math.PI)
  assert.ok(Math.abs(sine - source.peakSine) < 1e-12)
  luminance.sort((a, b) => a - b)
  const mid = luminance[Math.floor(luminance.length * 0.5)]
  const max = 8
  const values = Buffer.alloc(((w * h) / 2) * 3)
  // A soft shoulder caps the measured highlight. The moving solar
  // disc is added analytically in the shader after reconstruction.
  for (let y = 0; y < h / 2; y++)
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4
      const ratio = Math.max(data[k], data[k + 1], data[k + 2]) / mid
      const ceiling = 2.1
      const energy =
        ratio <= ceiling
          ? ratio
          : ceiling + (max - ceiling) * (1 - Math.exp(-(ratio - ceiling) / (max - ceiling)))
      const scale = energy / Math.max(1e-9, ratio * max * mid)
      for (let j = 0; j < 3; j++)
        values[(y * w + ((x - u + w * 1.5) % w)) * 3 + j] = Math.round(
          255 * Math.sqrt(Math.min(1, data[k + j] * scale)),
        )
    }
  const jpeg = execFileSync(
    'magick',
    [
      '-size',
      w + 'x' + h / 2,
      '-depth',
      '8',
      'RGB:-',
      '-strip',
      '-sampling-factor',
      '4:4:4',
      '-quality',
      '97',
      'jpg:-',
    ],
    { input: values, maxBuffer: 36 * 2 ** 20 },
  )
  const dest = name + '.jpg'
  assert.equal(hash(jpeg), source.packed, dest)
  await writeFile(join(folder, dest), jpeg)
  credits.push([dest, id, Object.keys(authors).join(', '), 'https://polyhaven.com/a/' + id].join(' · '))
  console.log(dest, jpeg.length, 'B')
}
await writeFile(join(folder, 'NOTICE.txt'), credits.join('\n') + '\n')
