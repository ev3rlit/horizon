/** Check the saved functional observations without a renderer, browser or engine imports. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const root = resolve(import.meta.dirname, '../../docs/features/cinematic-engine')
const path = (name) => resolve(root, 'evidence/03-integrated', name)
const json = (file) => JSON.parse(readFileSync(path(file + '.json'), 'utf8'))
const sha = (file) =>
  createHash('sha256')
    .update(readFileSync(path(file)))
    .digest('hex')
const { cases } = json('../../fixtures/02/cases')
const { stop, frames, perChannel } = cases['P5-C']
const { film } = cases['P1-A']
const fps = 24
// Decode the saved observations using the edit spans rather than the renderer's lookup.
const editor = JSON.parse(readFileSync(path('editor-browser.txt'), 'utf8').split('\n')[0])
assert.equal(editor.revision, 12)
assert.deepEqual(editor.roll[1].source, [26, 48])
assert.deepEqual(editor.final[1].source, [29, 51])
assert.equal(editor.replacement[1].bindings.actor, 'take8')
assert.equal(editor.final[1].bindings.actor, 'take7')
assert.deepEqual(editor.final[2], editor.roll[2])
assert.deepEqual(
  editor.decoded.map((p) => p.frame),
  [25, 26, 27],
)
for (const row of editor.decoded) {
  const clip = editor.final.find(
    (p) => p.track === 'foreground' && row.frame >= p.parent[0] && row.frame < p.parent[1],
  )
  const tick = row.frame - clip.parent[0] + clip.source[0]
  assert.equal(row.id, tick + 1)
  assert.equal(row.left, tick + 1)
  assert.equal(row.linear, Math.fround(tick / 72))
  assert.equal(row.red, Math.round(255 * (1.055 * (tick / 72) ** (1 / 2.4) - 0.055)))
}
const summary = []
for (const api of ['webgpu', 'webgl2']) {
  const read = (kind) => json(api + '-' + kind)
  const playback = read('playback')
  assert.deepEqual(
    playback.windows.map((w) => w.start),
    [1068, 1956, 2580, 2856],
  )
  for (const w of playback.windows) {
    assert.equal(w.frames.length, 25)
    assert(Math.abs(w.frames[24].dispatch - 1000) < 1000 / fps)
    w.frames.forEach((r, i) => {
      assert.equal(r.frame, w.start + i)
      assert.equal(r.cut, i === 0 || r.frame === 1080)
    })
  }
  assert.deepEqual(
    playback.probes.map((p) => p.frame),
    [1968, 1969, 1970],
  )
  for (const row of playback.probes)
    assert(row.exposed === row.covered && row.exposed > 100 && row.p95 <= 0.02)
  const play = read('play')
  assert.equal(play.api, api)
  assert.equal(play.frames, frames + 1)
  assert.equal(play.soloFrames, play.frames)
  assert.equal(play.views, cases['P1-B'].cycles * cases['P1-B'].second.length)
  assert.equal(play.soloMatches, 16)
  assert.deepEqual(play.differences, [])
  assert.deepEqual(play.input, ['scene', null, 'player'])
  assert.deepEqual(play.completed.values, [1, 1, 1, 1])
  assert.equal(play.completed.finalized, 3)
  assert.deepEqual(
    play.gameplay.map((row) => row.reply.tick),
    [7201, 7320, 7500],
  )
  assert.equal(new Set(play.gameplay.map((row) => row.pixels)).size, 3)
  assert.deepEqual(play.readback, [32, 48, 32, 64])
  assert.equal(play.requestedBytes, 144)
  assert.equal(play.settledBytes, 96)
  for (const frame of film) {
    const row = play.evidence.find((row) => row.frame === frame)
    assert(row && row.deviceGeneration === 1)
    assert.equal(row.sequence, frame + 1)
    assert.equal(row.tick, Math.floor((frame * 60) / fps))
    assert.equal(row.cut, frame === 1080)
    assert(Math.abs(row.delta - (row.cut ? 0 : 1 / fps)) < 1e-10)
  }
  assert.deepEqual(
    play.cutControl.map((c) => c.frame),
    [1080, 1081, 1082],
  )
  assert(play.cutControl.every((c) => c.p95 <= 0.02) && play.cutControl[0].max <= 0.002)
  const full = read('retake-full')
  const edit = read('retake')
  for (const [r, count, n, channels] of [
    [full, frames, 1, perChannel],
    [edit, 48, 4, 96000],
  ]) {
    assert.equal(r.api, api)
    assert.equal(r.sessions, 4)
    assert.match(r.key, /^[0-9a-f]{64}$/)
    assert.equal(r.amend, n === 4)
    assert.equal(r.probe.frame, stop)
    assert(r.probe.distinctPixels > 0)
    assert.notEqual(r.probe.take7, r.probe.stage1)
    assert.equal(r.browser, play.browser)
    assert.deepEqual([r.width, r.height, r.samples], [1392, 600, n])
    const [start, end] = r.frameRange
    assert.equal(end - start, count)
    assert.deepEqual(r.frameRange, n === 4 ? [2568, 2616] : [0, frames])
    assert.deepEqual(
      r.warmups.map((row) => [row.phase, row.first]),
      [
        ['interrupt', start],
        ['resume', stop],
        ['control', start],
      ],
    )
    assert.equal(r.resumed.interruption, stop)
    assert.equal(r.resumed.reused, stop - start)
    assert.equal(r.resumed.written, end - stop)
    assert.equal(r.resumed.samplesPerChannel, channels)
    assert.equal(r.comparison.exact, count)
    assert.equal(r.comparison.streams[0], r.comparison.streams[1])
    for (const row of r.comparison.frames) assert.equal(row.restarted, row.reference)
    for (const [name, length] of [
      ['spatial', count],
      ['temporal', count - 1],
    ]) {
      assert.deepEqual(r.comparison[name], { count: length * r.width * r.height * 3, mean: 0, p99: 0 })
    }
  }
  const loading = read('visibility')
  assert.equal(loading.late.writes, 0)
  assert.deepEqual(loading.late.active, ['east'])
  assert.equal(loading.late.rejected, 'cine.stale')
  assert.deepEqual(
    loading.late.displayed.map((f) => f.quality),
    ['safeView', 'markedProxy', 'exact', 'exact'],
  )
  assert(loading.late.latencyMs.every((t) => t >= cases['P1-C'].lateMs))
  assert(loading.master.elapsedMs >= cases['P1-C'].timeoutMs)
  assert.equal(loading.master.code, 'cine.missing')
  assert.equal(loading.master.submissions, 0)
  assert.deepEqual(loading.master.files, [])
  assert.equal(loading.public.decisions.length, 46)
  const sources = read('sources')
  assert.deepEqual(
    sources.inputs.map((s) => s.id),
    ['take7', 'stage1'],
  )
  for (const [i, s] of sources.sources.entries()) {
    assert.equal(s.digest, sources.inputs[i].digest)
    assert.deepEqual([s.renderCalls, s.audioCalls], [15, 6])
    assert.deepEqual(s.callsBefore, [s.renderCalls, s.audioCalls])
    for (const name of ['deniedOpen', 'deniedRead', 'deniedOutput'])
      assert.equal(s[name], 'cine.authority')
    for (const row of s.rows) {
      const ticks = row.samples === 4 ? [-3, -1, 1, 3] : [0]
      assert.deepEqual(
        row.trace.map((p) => p.numerator),
        ticks.map((t) => 16 * row.frame + t),
      )
      assert.equal(row.pcm, sources.sources[0].rows.find((other) => other.frame === row.frame).pcm)
    }
  }
  assert.deepEqual(loading.public.requests[0], loading.public.requests[1])
  assert.equal(loading.public.compared.length, 2)
  for (const row of loading.public.compared) {
    assert.equal(row.equalBytes, 232 * 100 * 3)
    assert.equal(row.hashes[0], row.hashes[1])
  }
  const coverage = read('coverage')
  assert.equal(coverage.rawSha256, sha(api + '-coverage.raw.json'))
  assert.equal(coverage.sheetSha256, sha(api + '-coverage.png'))
  const exact = coverage.readings.filter((r) => !r.missing && !r.duplicate)
  assert.equal(exact.length, 10)
  for (const row of exact) assert.deepEqual(row.counts, [256, 256, 256, 256])
  const changed = read('affected')
  assert.equal(changed.exact, frames)
  assert.deepEqual(changed.rendered, [frames, frames, 120])
  assert.equal(changed.files[1].imageSeries, changed.files.at(-1).imageSeries)
  summary.push({
    api,
    play: play.frames,
    pairedMatches: play.soloMatches,
    revealP95: Math.max(...playback.probes.map((p) => p.p95)),
    commands: play.completed.finalized,
    recovered: full.comparison.exact,
    pcm: full.resumed.samplesPerChannel,
    retake: edit.comparison.exact,
    fullAudio: full.comparison.audio,
    retakeAudio: edit.comparison.audio,
    faces: exact.length,
    partial: changed.selected,
  })
}
for (const key of ['fullAudio', 'retakeAudio']) assert.equal(summary[0][key], summary[1][key])
const sync = json('avsync')
assert.equal(sync.gain, 0)
assert.equal(sync.delivery.scheduled, 1)
assert.deepEqual(
  sync.pulses.map((p) => p.frame - sync.first),
  [0, 24000, 48000, 96000],
)
assert.deepEqual(
  sync.timings.map((s) => s.id),
  ['start', 'mouth', 'contact', 'end'],
)
assert(sync.timings.every((t) => Math.abs(t.skewMs) <= 1000 / fps))
console.log(JSON.stringify(summary, null, 2))
