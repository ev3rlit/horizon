import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { unzipSync } from 'three/addons/libs/fflate.module.js'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { Vector3 } from 'three'

export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const byte = (n) => Math.min(255, Math.max(0, Math.round(n)))
const ffmpeg = (input, args) =>
  execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '1', ...args], {
    input,
    maxBuffer: 64 * 1024 * 1024,
  })
function decode(bytes, side) {
  const rgb = ffmpeg(bytes, [
    '-i',
    'pipe:0',
    '-vf',
    'scale=' + side + ':' + side + ':flags=lanczos',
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
export async function writeMap(path, rgb, side) {
  const bytes = ffmpeg(rgb, [
    '-f',
    'rawvideo',
    '-pixel_format',
    'rgb24',
    '-video_size',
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
  await writeFile(path, bytes)
  return hash(bytes)
}

// Determine the green channel orientation from the signed correlation
// with the scan height. Source JPGs have their first row at the top.
// We store OpenGL (+V) slopes, even if the FBX package uses DirectX.
function normalOrientation(normal, height, side) {
  let x = 0,
    y = 0
  const stride = 3 * side
  for (let j = 1; j < side - 1; j++)
    for (let i = 1; i < side - 1; i++) {
      const k = j * stride + 3 * i
      x += (normal[k] - 127.5) * (height[k - 3] - height[k + 3])
      y += (normal[k + 1] - 127.5) * (height[k + stride] - height[k - stride])
    }
  if (!Number.isFinite(x + y) || !x || !y) throw Error('노멀 방향을 판정할 수 없습니다.')
  return {
    flipY: x * y < 0,
    correlation: [x, y].map((n) => Math.round((n / (side * side)) * 100) / 100),
  }
}

export function readFbx(bytes) {
  const scene = new FBXLoader().parse(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    '',
  )
  scene.updateMatrixWorld(true)
  const pieces = []
  scene.traverse((o) => {
    if (o.isMesh) pieces.push(o)
  })
  assert.equal(pieces.length, 1, '선택한 계층에는 FBX 메시가 하나여야 합니다.')
  const mesh = pieces[0]
  const g = mesh.geometry.applyMatrix4(mesh.matrixWorld)
  assert.ok(g.attributes.uv && g.attributes.normal && !g.index)
  g.scale(0.01, 0.01, 0.01)
  g.computeBoundingBox()
  return { shape: g, extent: g.boundingBox.getSize(new Vector3()).toArray() }
}

export async function readScan(dir, source, side, baseSide = side) {
  const bytes = await readFile(join(dir, source.archive))
  assert.equal(hash(bytes), source.sha256, '원본 버전이 다릅니다. ' + source.archive)
  // Never extract paths from a ZIP. Restrict names and decoded size even
  // though only the pinned, signed-off packages are accepted above.
  const images = {}
  const zip = unzipSync(bytes, {
    filter: (f) =>
      f.originalSize < 96 * 1024 ** 2 &&
      /^[\w.-]+(?:\.fbx|\.json|_(?:AO|Normal|Roughness|BaseColor|Displacement|Bump|Cavity)\.jpg)$/i.test(
        f.name,
      ),
  })
  let meta, geometry
  for (const [name, data] of Object.entries(zip)) {
    if (name.endsWith('.json')) meta = JSON.parse(Buffer.from(data))
    else if (/\.fbx$/i.test(name)) geometry = readFbx(data)
    else {
      const channel = name.slice(name.lastIndexOf('_') + 1, -4)
      images[channel] = decode(data, channel === 'BaseColor' ? baseSide : side)
    }
  }
  assert.equal(meta?.id, source.id)
  const { Normal: normal, AO: ao, BaseColor: base, Cavity: cavity, Roughness: rough } = images
  const height = images.Displacement ?? images.Bump
  assert.ok(normal && ao && base && cavity && rough && height)
  const { flipY, correlation } = normalOrientation(normal, height, side)
  const properties = Buffer.alloc(side * side * 3)
  for (let k = 0; k < normal.length; k += 3) {
    if (flipY) normal[k + 1] = 255 - normal[k + 1]
    properties[k] = byte(ao[k] * (0.68 + (0.32 * cavity[k]) / 255))
    properties[k + 1] = rough[k]
    properties[k + 2] = height[k]
  }
  const value = (key) => meta.meta.find((row) => row.key === key)?.value
  const extent = geometry?.extent ?? [
    ...value('scanArea').split('x').map(parseFloat),
    parseFloat(value('height')),
  ]
  assert.ok(extent.length === 3 && extent.every((n) => n > 0 && Number.isFinite(n)))
  return { side, base, normal, properties, shape: geometry?.shape, extent, flipY, correlation }
}
