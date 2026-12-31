/** Replay archived film receipts with only Node and the raw evidence, without running the renderers.
 * The media bodies are checked at export by tools/offline/reel.mjs. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const path = (p) =>
  process.argv[2] && !p.startsWith('../') ? resolve(process.argv[2], p) : new URL(p, import.meta.url)
const read = (n) => JSON.parse(readFileSync(path(n + '.json')))
const { clip, views, still } = read('../../fixtures/02/shots')
const { production, statistics } = read('../../fixtures/02/criteria')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const key = (x) =>
  sha(
    JSON.stringify(x, (_k, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    ),
  )
const id = (x) => assert.match(x, /^[0-9a-f]{64}$/)
const layers = [
  'emission',
  'direct',
  'indirect',
  'radiance',
  'variance',
  'counts',
  'normal',
  'instance',
  'depth',
]
const mute = sha(new Uint8Array(8000))
const result = {}
for (const [i, name] of ['structure', 'desert'].entries()) {
  const { scenes, source, build, surface } = read('clip-' + name)
  const { frame, report } = read('grouped/' + name)
  assert.equal(frame.sourceKey, source)
  assert.equal(frame.time, still.seconds)
  assert.equal(report.cut.signature, surface)
  assert.equal(report.build, build)
  assert.equal(scenes.length, clip.count)
  const cameras = read('moving').filter((r) => r.name === name)
  assert.deepEqual(cameras.map((c) => c.api).sort(), ['webgl2', 'webgpu'])
  const { job, key: jobKey, frames, decoded, probe, summary, video, audio } = read('film-' + name)
  const { width, height } = job
  const { sequenceSPP: spp } = production
  const expectedCounts = sha(new Uint8Array(new Uint32Array(width * height).fill(spp).buffer))
  assert.deepEqual(job.frameRange, [clip.first, clip.count])
  assert.deepEqual([width, height], views[i].size)
  assert(job.mux && !job.auxiliary && job.api === 'cpu' && job.view === name && job.samples === 1)
  assert.equal(job.source, source)
  assert.equal(job.inputs.source, key(source))
  assert.equal(job.inputs.assets, key(source))
  assert.equal(job.inputs.edit, key(null))
  assert.equal(jobKey, key(job))
  id(video)
  id(audio)
  assert.equal(frames.length, clip.count)
  assert.equal(decoded.length, clip.count)
  assert.equal(new Set(decoded).size, clip.count)
  const [image, sound] = probe.streams
  assert.equal(image.codec_name, 'ffv1')
  assert.equal(image.r_frame_rate, clip.fps + '/1')
  assert.deepEqual([image.width, image.height], [width, height])
  assert.equal(sound.codec_name, 'pcm_s16le')
  assert.equal(sound.channels, 2)
  assert.equal(+sound.sample_rate, 48000)
  assert.equal(+probe.format.duration, clip.periodSeconds)
  const distinct = new Set()
  let cameraErrorM = 0,
    rulerComparisons = 0
  for (const [n, { receipt, data, hash }] of frames.entries()) {
    const time = n / clip.fps,
      shot = scenes[n]
    id(decoded[n])
    assert.equal(shot.n, n)
    assert.equal(shot.time, time)
    id(shot.view)
    assert.notEqual(shot.view, frame.viewKey)
    for (const camera of cameras) {
      const p = camera.motion.frames[n]
      assert.equal(p.n, n)
      assert.equal(p.time, time)
      assert.equal(camera.frame.sourceKey, source)
      cameraErrorM = Math.max(
        cameraErrorM,
        Math.hypot(...p.position.map((x, k) => x - shot.position[k])),
      )
    }
    assert.equal(key(data), hash)
    assert.equal(data.frame, n)
    assert.equal(data.key, shot.key)
    assert.equal(data.job, key(job.inputs))
    assert.deepEqual(data.samples, [{ time, weight: 1 }])
    assert.equal(data.pcmCalls, 1)
    assert.deepEqual(Object.keys(data.hashes).sort(), [...layers].sort())
    Object.values(data.hashes).forEach(id)
    assert.equal(data.hashes.counts, expectedCounts)
    assert(data.maxPassError >= 0 && data.maxPassError <= statistics.linearAbsolute)
    assert(Number.isFinite(data.maxRoundingError) && data.maxRoundingError >= 0)
    id(data.png)
    assert.deepEqual(receipt, { key: jobKey, frame: n, start: n * 2000, png: data.png, pcm: mute })
    if (i === 1) {
      assert.equal(data.proof.ev, -4)
      id(data.proof.sha256)
      id(data.proof.look)
      assert.equal(new Set([data.proof.sha256, data.proof.look, data.png]).size, 3)
    } else assert.equal(data.proof, undefined)
  }
  assert(cameraErrorM <= 1e-10)
  for (const k of ['key', 'view']) assert.equal(new Set(scenes.map((s) => s[k])).size, clip.count)
  if (i === 1)
    for (const mark of read('rulers').filter((x) => x.radius === 64)) {
      assert.equal(
        mark.n,
        Math.ceil((Math.hypot(mark.mark.position[0], mark.mark.position[2]) * clip.count) / 64),
      )
      for (const row of mark.rows) {
        assert.equal(row.key, scenes[row.n].key)
        distinct.add(row.n)
        rulerComparisons++
      }
    }
  assert.equal(rulerComparisons, i === 1 ? 36 : 0)
  assert.equal(distinct.size, i === 1 ? 18 : 0)
  assert.deepEqual(summary, {
    key: jobKey,
    view: name,
    width,
    height,
    frames: frames.length,
    rulerComparisons,
    distinctRulerFrames: distinct.size,
    spp,
    paths: frames.length * spp * width * height,
    pcmBytes: frames.length * 8000,
    maxPassError: Math.max(...frames.map((x) => x.data.maxPassError)),
    maxRoundingError: Math.max(...frames.map((x) => x.data.maxRoundingError)),
    ffv1MatchingRgbFrames: decoded.length,
  })
  const copies = read('copies-' + name)
  const sources =
    i === 0
      ? [['A.mp4', '']]
      : [
          ['B.mp4', '.look'],
          ['B-exposure.mp4', '.proof'],
          ['B-default.mp4', ''],
        ]
  assert.equal(copies.length, sources.length)
  for (const [j, [file, suffix]] of sources.entries()) {
    const copy = copies[j]
    assert.equal(copy.file, file)
    assert.equal(copy.suffix, suffix)
    assert.equal(copy.view, name)
    assert.deepEqual(copy.sourceSize, [width, height])
    id(copy.sha256)
    const pngs = frames.map(({ data }) =>
      suffix === '' ? data.png : suffix === '.look' ? data.proof.look : data.proof.sha256,
    )
    assert.equal(copy.images, sha(pngs.join('')))
    assert(+copy.probe.format.size > 0 && copy.probe.streams.length === 1)
    const [v] = copy.probe.streams
    assert.equal(v.codec_type, 'video')
    assert.equal(v.codec_name, 'h264')
    assert.equal(v.pix_fmt, 'yuv420p')
    assert.deepEqual([v.width, v.height], [width + (width % 2), height + (height % 2)])
    assert.equal(v.r_frame_rate, clip.fps + '/1')
    assert.equal(+v.nb_read_frames, clip.count)
    assert.equal(+v.duration, clip.periodSeconds)
  }
  result[name] = {
    screening: Object.fromEntries(copies.map((c) => [c.file, c.sha256])),
    ...summary,
    cameraErrorM,
    source,
    build,
    surface,
    video,
    audio,
    decoded: key(decoded),
  }
}
console.log(JSON.stringify(result, null, 2))
