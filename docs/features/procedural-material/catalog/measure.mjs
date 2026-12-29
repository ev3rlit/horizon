// Development-only collector. No reference image or spatial samples leave this process.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, appendFileSync, existsSync } from 'node:fs'
import { rows } from './audit.mjs'
import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
const layouts = JSON.parse(readFileSync(new URL('./channels.json', import.meta.url)))
const [metadata, ledger, flag] = process.argv.slice(2)
assert.equal(flag, '--fetch', 'Pass assets metadata JSON, development ledger path and --fetch')
const meta = JSON.parse(readFileSync(metadata))
const known = new Set(
  existsSync(ledger)
    ? readFileSync(ledger, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((s) => {
          const r = JSON.parse(s)
          return r.id + '/' + r.key
        })
    : [],
)
const round = (x) => Number(x.toFixed(6))
const sha = (data) => createHash('sha256').update(data).digest('hex')
const N = 128
function run(command, args, input) {
  return new Promise((resolve, reject) => {
    const p = spawn(command, args),
      out = [],
      err = []
    p.stdout.on('data', (v) => out.push(v))
    p.stderr.on('data', (v) => err.push(v))
    p.once('error', reject)
    p.on('exit', (code) => {
      if (code) reject(new Error(command + ' ' + code + ' ' + Buffer.concat(err).toString().slice(-140)))
    })
    p.on('close', (code) => {
      if (!code) resolve(Buffer.concat(out))
    })
    p.stdin.on('error', reject)
    p.stdin.end(input)
  })
}
const fetchData = (url) =>
  run('curl', [
    '-fsS',
    '--max-time',
    '30',
    '--retry',
    '1',
    '--retry-max-time',
    '40',
    '-A',
    'Everlight/1.0 (offline procedural material reference measurements)',
    url,
  ])
function dimensions(buf) {
  assert.equal(buf.readUInt16BE(), 0xffd8)
  for (let p = 2; p < buf.length;) {
    assert.equal(buf[p], 255)
    if ([192, 193, 194, 195].includes(buf[p + 1]))
      return [buf.readUInt16BE(p + 7), buf.readUInt16BE(p + 5)]
    p += 2 + buf.readUInt16BE(p + 2)
  }
  throw Error('JPEG frame missing')
}
const linear = Array.from({ length: 256 }, (_, i) =>
  i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4,
)
function analyze(buf, width, height) {
  const lum = new Float64Array(N * N)
  for (let i = 0; i < lum.length; i++)
    lum[i] =
      0.2126 * linear[buf[3 * i]] + 0.7152 * linear[buf[3 * i + 1]] + 0.0722 * linear[buf[3 * i + 2]]
  const ranked = Array.from(lum.keys()).sort((a, b) => lum[a] - lum[b])
  const palette = [0.12, 0.5, 0.88].map((q) => {
    const window = ranked.slice(Math.floor((q - 0.08) * lum.length), Math.floor((q + 0.08) * lum.length))
    return [0, 1, 2].map((c) =>
      round(window.reduce((sum, i) => sum + linear[buf[3 * i + c]], 0) / window.length),
    )
  })
  let xx = 0,
    yy = 0,
    xy = 0
  for (let y = 1; y < N - 1; y++)
    for (let x = 1; x < N - 1; x++) {
      const i = y * N + x,
        dx = (lum[i + 1] - lum[i - 1]) / width,
        dy = (lum[i + N] - lum[i - N]) / height
      xx += dx * dx
      yy += dy * dy
      xy += dx * dy
    }
  const coherence = Math.hypot(xx - yy, 2 * xy) / (xx + yy || 1)
  const direction = coherence > 0.04 ? round((Math.atan2(2 * xy, xx - yy) + Math.PI) * 0.5) : null
  const mean = lum.reduce((a, b) => a + b, 0) / lum.length
  const variance = lum.reduce((v, x) => v + (x - mean) ** 2, 0) / lum.length
  // Diameter proxy from the half-correlation length, independently along both axes.
  function diameter(step, axis) {
    for (let d = 1; d <= 32; d++) {
      let sum = 0
      for (let y = 0; y < N - (step === N ? d : 0); y++)
        for (let x = 0; x < N - (step === 1 ? d : 0); x++) {
          const i = y * N + x
          sum += (lum[i] - lum[i + d * step]) ** 2
        }
      if (sum / (N * (N - d)) >= variance) return (2 * d * axis) / N
    }
    return axis / 2
  }
  return {
    palette,
    direction,
    coherence: round(coherence),
    rms: round(Math.sqrt(variance)),
    pitchM: variance > 1e-9 ? round(Math.min(diameter(1, width), diameter(N, height))) : null,
  }
}
// Development check only. The normal evidence is deliberately absent from the generator.
function normalEvidence(bytes) {
  const angles = [],
    mean = [0, 0, 0]
  for (let i = 0; i < bytes.length; i += 3) {
    const x = bytes[i] / 127.5 - 1,
      y = bytes[i + 1] / 127.5 - 1,
      z = bytes[i + 2] / 127.5 - 1
    const len = Math.hypot(x, y, z)
    angles.push((Math.atan2(Math.hypot(x, y), z) * 180) / Math.PI)
    mean[0] += x / len
    mean[1] += y / len
    mean[2] += z / len
  }
  angles.sort((a, b) => a - b)
  return {
    mean: mean.map((x) => round(x / angles.length)),
    angleDeg: [0.1, 0.5, 0.9].map((q) => round(angles[Math.floor(q * angles.length)])),
  }
}
const jobs = []
for (const row of rows) {
  const id = row.asset_id
  assert.equal(meta[id]?.files_hash, row.files_hash, id)
  const layout = layouts.layouts[layouts.byId[id]]
  for (const key of process.argv.includes('--normals')
    ? ['nor_gl']
    : [
        'Diffuse',
        'diff_png',
        'col1',
        'col2',
        'col_01',
        'col_02',
        'col_03',
        'col_1',
        'col_2',
        'coll1',
        'coll2',
        'Rough',
      ]) {
    if (!layout[key]?.['1k']?.includes('jpg') || known.has(id + '/' + key)) continue
    jobs.push({ id, key, row })
  }
}
let count = 0,
  failed = 0
async function sample({ id, key, row }) {
  const suffix = key === 'Diffuse' ? 'diff' : key === 'Rough' ? 'rough' : key
  const standard =
    'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/' + id + '/' + id + '_' + suffix + '_1k.jpg'
  let url = standard,
    bytes
  try {
    if (key !== 'Rough' && key !== 'Diffuse' && key !== 'nor_gl') throw Error('alternate')
    bytes = await fetchData(url)
  } catch {
    const files = JSON.parse(await fetchData('https://api.polyhaven.com/files/' + id))
    const source = files[key]['1k'].jpg
    url = source.url
    assert.ok(url.startsWith('https://dl.polyhaven.org/'))
    bytes = await fetchData(url)
    assert.equal(bytes.length, source.size)
  }
  const size = dimensions(bytes)
  const rgb = await run(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-threads',
      '1',
      '-filter_threads',
      '1',
      '-i',
      'pipe:0',
      '-vf',
      'scale=128:128:flags=area',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    bytes,
  )
  assert.equal(rgb.length, N * N * 3)
  const invalid = Number(row.width_mm) < 0.001
  const summary =
    key === 'nor_gl'
      ? normalEvidence(rgb)
      : key === 'Rough'
        ? { roughness: round(rgb.reduce((a, b) => a + b, 0) / rgb.length / 255) }
        : analyze(rgb, invalid ? 1 : row.width_mm / 1000, invalid ? 1 : row.height_mm / 1000)
  if (invalid && key !== 'Rough' && key !== 'nor_gl') {
    summary.pitchM = null
    summary.direction = null
    summary.coherence = null
  }
  appendFileSync(
    ledger,
    JSON.stringify({
      id,
      key,
      size,
      url,
      sha256: sha(bytes),
      bytes: bytes.length,
      authors: meta[id].authors,
      revision: row.files_hash,
      ...summary,
    }) + '\n',
  )
}
async function worker() {
  while (jobs.length) {
    const job = jobs.shift()
    try {
      await sample(job)
      if (++count % 100 === 0) console.log(count, jobs.length)
    } catch (e) {
      console.error(job.id, job.key, e.message)
      failed++
    }
    await pause(140)
  }
}
await Promise.all(Array.from({ length: 6 }, worker))
console.log({ count, failed })
if (failed) process.exitCode = 1
