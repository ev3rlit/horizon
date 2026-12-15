// Audit the archived measurements and their cross-references on machines
// without a GPU, media codecs, or the large expedition output directory.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { hash } from '../scripts/alpine-audit.mjs'
const raw = (file) => readFileSync('docs/measurements/ta/alpine/' + file)
const read = (name) => JSON.parse(raw(name + '.json'))
const lift = read('lift')
const motion = read('motion')
const ascent = read('ascent')
const checksum = /^[a-f0-9]{64}$/

test('The two vegetation passes follow the same physical path, frame and focal length', () => {
  for (const [film, control, seconds] of [
    [motion, 'trace', 12],
    [lift, 'instanced', 30],
  ]) {
    assert.equal(film.preview, false)
    assert.equal(film.count, seconds * film.fps)
    assert.equal(film.document, read('evidence').worlds[film.id].sha256)
    const { hybrid, compare } = film.versions
    const left = film.versions[control]
    for (const v of [hybrid, compare, left]) {
      assert.equal(v.frames.length, film.count)
      for (const f of v.frames) assert.match(f.sha256, checksum)
    }
    for (let i = 0; i < film.count; i++) {
      const a = left.frames[i],
        b = hybrid.frames[i],
        c = compare.frames[i]
      assert.deepEqual(a.pose, b.pose)
      assert.equal(a.clearance, b.clearance)
      assert.ok(a.clearance > 0.22)
      for (const f of [a, b, c]) {
        assert.equal(f.frame, i)
        assert.equal(f.edge, c.edge)
      }
      assert.equal(a.seconds, b.seconds)
      assert.ok(Math.abs(a.seconds - i / film.fps) < 1e-8)
      assert.ok(c.edge >= 0 && c.edge <= film.width)
      if (i) assert.ok(c.edge <= compare.frames[i - 1].edge)
    }
    assert.equal(compare.frames.at(-1).edge, 0)
  }
})

test('Rebuild all ascent percentiles and local LOD crossings from the archived luminance samples', () => {
  const binary = raw('ascent.json.gz')
  assert.equal(hash(binary), ascent.samplesSha256)
  assert.equal(ascent.sha256, lift.document)
  const samples = JSON.parse(gunzipSync(binary))
  const rounded = (n) => Number(n.toFixed(5))
  const percentile = (xs, p) => xs.toSorted((a, b) => a - b)[Math.ceil(p * xs.length) - 1]
  for (const [key, m] of Object.entries(ascent.modes)) {
    const rows = samples[key]
    assert.equal(rows.length, 22 * lift.fps + 1)
    for (const [i, r] of rows.entries()) {
      assert.equal(r.i, i)
      assert.ok(Math.abs(r.clearance - lift.versions[key].frames[i].clearance) < 0.00001)
      if (i) assert.ok(r.clearance >= rows[i - 1].clearance)
    }
    const diffs = rows.slice(1).map((r) => r.residual)
    for (const q of [50, 95, 99]) assert.equal(percentile(diffs, q / 100), m.residual['p' + q])
    assert.equal(Math.max(...diffs), m.worst.residual)
    assert.deepEqual(rows[m.worst.i], m.worst)
    assert.equal(m.cuts.length, 8)
    for (const cut of m.cuts) {
      const i = lift.versions[key].frames.findIndex((r) => r.clearance >= cut.distance)
      assert.equal(cut.i, i)
      const local = rows
        .slice(i - 10, i + 11)
        .filter((r) => r.i !== i)
        .map((x) => x.residual)
      assert.equal(local.length, 20)
      assert.equal(percentile(local, 0.5), cut.nearbyMedian)
      assert.equal(rounded(rows[i].residual / cut.nearbyMedian), cut.relative)
    }
  }
})

test('The movement, wind and fixed-time comparisons use the largest residuals in the survey', () => {
  const data = read('isolation')
  assert.equal(data.sha256, lift.document)
  let samples = 0
  assert.equal(Object.keys(data.observations).length, 8)
  for (const rows of Object.values(data.observations)) {
    assert.deepEqual(
      rows.map((r) => r.frame),
      ['hybrid', 'instanced'].map((k) => ascent.modes[k].worst.i),
    )
    for (const r of rows) {
      assert.ok(r.combined.mean > 0)
      const pairs = [r.repeat, ...r.later, ...r.steady.flatMap((k) => [k.repeat, k.settled])]
      assert.equal(pairs.length, 22)
      for (const diff of pairs) {
        assert.equal(diff.changed, 0)
        assert.equal(diff.max, 0)
        samples++
      }
    }
  }
  assert.equal(samples, 352)
  assert.ok(read('isolation-first').observations.coarse.some((r) => r.repeat.changed > 0))
})

test('Each scored film preserves compressed video packets and references the original renderer output', () => {
  const inputs = {
    'Alpine.mp4': [read('film').sha256, 1440],
    'Underleaf.mp4': [motion.streams.compare.sha256, motion.count],
    'Ascent.mp4': [lift.streams.compare.sha256, lift.count],
  }
  const { tracks } = read('mix')
  assert.deepEqual(tracks.map((t) => t.file).sort(), Object.keys(inputs).sort())
  for (const t of tracks) {
    const [video, audio] = t.streams
    assert.match(t.sha256, checksum)
    assert.match(t.videoBefore, checksum)
    assert.equal(t.videoBefore, t.videoAfter)
    assert.deepEqual([t.input, Number(video.nb_frames)], inputs[t.file])
    assert.deepEqual(
      [video.width, video.height, audio.channels, Number(audio.sample_rate)],
      [1920, 800, 2, 48000],
    )
    assert.equal(Number(video.duration), t.duration)
    assert.ok(Math.abs(Number(audio.duration) - t.duration) < 0.025)
    assert.ok(t.peak > t.rms && t.peak < 1 && t.rms > 0.001)
  }
})

test('Every walk binds the real packaged player, capture bytes and two audio decodes to the replay', () => {
  const launch = read('launchers')
  const app = launch.Underleaf.sha256
  assert.equal(new Set(Object.values(launch).map((r) => r.sha256)).size, 1)
  assert.equal(launch.Underleaf.params.bookmark, 'cushion')
  for (const [run, replay] of [
    ['live', 'replay-busy'],
    ['live', 'replay'],
    ['paced-first', 'paced-first-replay'],
    ['paced', 'paced-replay'],
  ]) {
    const files = read(run)
    const recording = read(replay).recordings
    for (const id of ['07-jungfrau', '08-romsdalen']) {
      const clip = files[id],
        { data, regular, direct, sha256 } = recording[id]
      assert.equal(clip.appSha256, app)
      assert.equal(clip.sha256, sha256)
      assert.equal(regular.pcm, direct.pcm)
      assert.match(direct.pcm, checksum)
      assert.ok(clip.audio.rms > 0.001 && clip.audio.peak < 1)
      assert.equal(data.total, clip.frames)
      assert.equal(data.corrupted, 0)
      assert.equal(data.error, null)
      assert.ok(Math.abs(data.tail - clip.duration) < 0.35)
      if (run.startsWith('paced')) {
        const ts = clip.capture.requests
        assert.equal(clip.capture.method, 'requestFrame')
        assert.ok(ts.length >= clip.frames)
        assert.ok(ts.slice(1).every((v, i) => v - ts[i] >= 22))
        assert.equal(clip.timing.under17ms, 0)
      }
      if (run === 'paced') assert.equal(data.dropped, 0)
    }
  }
})
