// node offline.mjs <capture-root>/webgl2 <new-output.json>  (or webgpu)
// Display RGB8 only. C compares adjacent cameras; F compares equal cameras.
// A nonzero C difference is expected. Neither metric diagnoses surface continuity by itself.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'

const hash = (b) => createHash('sha256').update(b).digest('hex')
const width = 1920,
  height = 1080
const sweep = 120,
  motion = 600

// One software decoder, no scaling, no frame-rate conversion. Keep two RGB buffers.
export async function decode(images, bytes, visit) {
  const ff = spawn(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-xerror',
      '-nostdin',
      '-cpucount',
      '1',
      '-filter_threads',
      '1',
      '-filter_complex_threads',
      '1',
      '-hwaccel',
      'none',
      '-threads:v',
      '1',
      '-f',
      'image2pipe',
      '-c:v',
      'png',
      '-i',
      'pipe:0',
      '-map',
      '0:v:0',
      '-fps_mode',
      'passthrough',
      '-pix_fmt',
      'rgb24',
      '-threads:v',
      '1',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  )
  const done = new Promise((resolve, reject) => {
    ff.once('error', reject)
    ff.once('close', (code, signal) =>
      code === 0 ? resolve() : reject(Error('ffmpeg: ' + (signal ?? code))),
    )
  })
  async function consume() {
    let previous = Buffer.allocUnsafe(bytes),
      current = Buffer.allocUnsafe(bytes)
    let filled = 0,
      count = 0
    for await (const part of ff.stdout) {
      for (let p = 0; p < part.length;) {
        const n = part.copy(current, filled, p, Math.min(part.length, p + bytes - filled))
        p += n
        filled += n
        if (filled !== bytes) continue
        visit(count++, previous, current)
        const spare = previous
        previous = current
        current = spare
        filled = 0
      }
    }
    assert.equal(filled, 0, 'Truncated RGB frame')
    return count
  }
  try {
    const [count] = await Promise.all([consume(), pipeline(images, ff.stdin), done])
    return count
  } catch (err) {
    ff.kill()
    throw err
  }
}

function stats(hist, samples, total, max, worst) {
  let p99 = 0,
    rank = Math.ceil(0.99 * samples)
  while (rank > hist[p99]) rank -= hist[p99++]
  return { samples, mean: total / samples, p99, max, worst }
}

// Same channel ordering, nearest-rank p99 and first (x, y, channel) maximum as measurement.ts.
export function series(w) {
  const all = new Float64Array(256),
    rows = []
  let samples = 0,
    total = 0,
    peak
  function pair(names, a, b) {
    assert.equal(a.length, b.length)
    assert.equal(a.length % (3 * w), 0)
    const hist = new Uint32Array(256)
    let sum = 0,
      max = 0,
      worst = 0,
      variedA = false,
      variedB = false
    for (let i = 0; i < a.length; i++) {
      const d = Math.abs(a[i] - b[i])
      variedA ||= a[i] !== a[i % 3]
      variedB ||= b[i] !== b[i % 3]
      sum += d
      hist[d]++
      if (d > max) {
        max = d
        worst = i
      }
    }
    assert.ok(variedA && variedB, 'Empty presentation: ' + names.join(' / '))
    const at = [Math.floor(worst / 3) % w, Math.floor(worst / (w * 3)), worst % 3]
    const row = { frames: names, ...stats(hist, a.length, sum, max, at) }
    for (let i = 0; i < 256; i++) all[i] += hist[i]
    samples += a.length
    total += sum
    if (!peak || max > peak.max) peak = row
    rows.push(row)
  }
  function summary() {
    assert.ok(peak)
    return {
      pairs: rows.length,
      changedPairs: rows.filter((r) => r.max > 0).length,
      changedChannels: samples - all[0],
      peakFrames: peak.frames,
      ...stats(all, samples, total, peak.max, peak.worst),
    }
  }
  return { pair, rows, summary }
}

async function analyze(dir) {
  const raw = readFileSync(join(dir, 'report.json'))
  const { api, build, frames, stage } = JSON.parse(raw)
  assert.ok(['webgl2', 'webgpu'].includes(api) && build)
  assert.equal(stage, 'complete', 'Incomplete capture')
  const byName = new Map(frames.map((f) => [f.name, f]))
  assert.equal(byName.size, frames.length, 'Duplicate frame names')
  const names = Array.from({ length: sweep }, (_, i) => 'C-' + i)
  for (let i = 0; i < motion; i++) names.push('F-detail-' + i, 'F-auto-' + i)
  function* images() {
    for (const [i, name] of names.entries()) {
      const f = byName.get(name)
      assert.ok(f && f.width === width && f.height === height, 'Missing or wrong size: ' + name)
      if (i < sweep) assert.equal(f.sweep, i, name)
      else {
        assert.equal(f.motion, Math.floor((i - sweep) / 2), name)
        assert.equal(f.full, (i - sweep) % 2 === 0, name)
      }
      const png = readFileSync(join(dir, name + '.png'))
      assert.equal(hash(png), f.sha256, 'Changed ' + name)
      assert.ok(
        png.readUInt32BE(0) === 0x89504e47 &&
          png.readUInt32BE(16) === width &&
          png.readUInt32BE(20) === height &&
          png[24] === 8 &&
          [2, 6].includes(png[25]),
        'Invalid PNG: ' + name,
      )
      yield png
    }
  }
  const c = series(width),
    f = series(width)
  const n = await decode(images(), width * height * 3, (i, a, b) => {
    if (i > 0 && i < sweep) c.pair([names[i - 1], names[i]], a, b)
    if (i >= sweep && (i - sweep) % 2 === 1) f.pair([names[i - 1], names[i]], a, b)
    if ((i + 1) % 120 === 0) console.error(api, 'decoded', i + 1, '/', names.length)
  })
  assert.equal(n, names.length)
  assert.equal(c.rows.length, sweep - 1)
  assert.equal(f.rows.length, motion)
  return {
    api,
    build,
    reportSha256: hash(raw),
    width,
    height,
    decoded: n,
    metric:
      'Absolute display RGB8 component differences, p99 nearest rank, worst [x,y,channel] zero-based',
    summary: { C: c.summary(), F: f.summary() },
    C: c.rows,
    F: f.rows,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , dir, out] = process.argv
  assert.ok(
    dir && out && process.argv.length === 4,
    'Usage: node offline.mjs <api-directory> <new-output.json>',
  )
  const result = await analyze(dir)
  writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })
  console.log(
    JSON.stringify(
      { api: result.api, build: result.build, decoded: result.decoded, ...result.summary },
      null,
      2,
    ),
  )
}
