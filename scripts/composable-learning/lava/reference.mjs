// Evaluation input only. The coast importer has already oriented the tangent Y component.
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const dir = 'examples/studio/assets/coast/generated/'
const linear = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
export function scan(n) {
  const {
    id,
    extent: [w, h, depth],
    side,
  } = JSON.parse(readFileSync(dir + 'catalog.json')).lava
  assert.equal(id, 'tfyhfgzl')
  const inputs = {}
  function decode(name, width) {
    const path = dir + 'lava-' + name + '.jpg'
    inputs[name] = createHash('sha256').update(readFileSync(path)).digest('hex')
    const data = execFileSync(
      'ffmpeg',
      ['-nostdin', '-v', 'error', '-i', path, '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'],
      { maxBuffer: 32 * 1024 ** 2 },
    )
    assert.equal(data.length, width * width * 3)
    assert.equal(width % n, 0)
    const k = width / n
    const out = new Float64Array(n * n * 3)
    const lut = Float64Array.from(
      { length: 256 },
      (_, v) =>
        (name === 'albedo' ? linear(v / 255) : name === 'normal' ? (2 * v) / 255 - 1 : v / 255) /
        (k * k),
    )
    for (let y = 0; y < width; y++)
      for (let x = 0; x < width; x++) {
        const j = 3 * (n * Math.floor(y / k) + Math.floor(x / k))
        for (let c = 0; c < 3; c++) out[j + c] += lut[data[3 * (y * width + x) + c]]
      }
    return out
  }
  const color = decode('albedo', side),
    normal = decode('normal', side),
    arm = decode('arm', 1024)
  const roughness = new Float32Array(n * n),
    heightM = new Float32Array(n * n)
  for (let i = 0; i < n * n; i++) {
    const j = 3 * i,
      l = Math.hypot(normal[j], normal[j + 1], normal[j + 2])
    assert(l > 0)
    for (let c = 0; c < 3; c++) normal[j + c] /= l
    roughness[i] = arm[j + 1]
    heightM[i] = (arm[j + 2] - 0.5) * depth
  }
  return {
    inputs,
    surface: {
      commit: id + '-' + n,
      datum: 'neutral',
      boundary: 'valid',
      normalY: 'up',
      colorEncoding: 'linear',
      samples: {
        width: n,
        height: n,
        extentM: [w, h],
        color,
        normal,
        roughness,
        heightM,
        metallic: new Float32Array(n * n),
      },
    },
  }
}
