// Regression oracle for the entire command pipeline. FFmpeg consumes the
// original recordings separately and never receives a gain from the engine.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cli, processRun, root } from './process.js'

const out = join(root, 'artifacts/cli')
await mkdir(out, { recursive: true })
const project = await mkdtemp(join(out, 'crossing-'))
const save = (file, doc) => writeFile(join(project, file), JSON.stringify(doc, null, 2) + '\n')
const flags = ['--project', project, '--read-only']
const call = (args, input) => cli([...args, ...flags], 0, input).value
const pipe = (args, input) => {
  const result = processRun([...args, ...flags, '--pass-through'], input)
  assert.equal(result.status, 0, result.stderr || result.stdout.slice(0, 400))
  assert.equal(result.stderr, '')
  return result.stdout
}
const ffmpeg = (args, input) =>
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args], { input, maxBuffer: 16 * 1024 * 1024 })
const files = (name) => join(root, 'examples/studio/assets/field-audio', name + '.ogg')

// A repeated input targets the already active fade. The core retains all
// three emissions but should only start the two transitions below.
await copyFile(join(root, 'packages/cli/examples/watch.game.json'), join(project, 'game.json'))
await save('inputs.json', [
  { at: 0.37, event: 'spot', entity: 'Watch' },
  { at: 0.68, event: 'spot', entity: 'Watch' },
  { at: 1.6, event: 'leave', entity: 'Watch' },
])
const score = [
  ...['wind', 'water'].map((id) => call(['create', 'music-stem', id])),
  ...[
    ['engage', 'water', '840ms'],
    ['clear', 'wind', '640ms'],
  ].map(([event, target, duration]) =>
    call([
      'create',
      'music-route',
      event,
      '--entity',
      'Watch',
      '--target',
      target,
      '--duration',
      duration,
    ]),
  ),
]
await writeFile(
  join(project, 'river.music.json'),
  pipe(['create', 'music', 'River', '--with', '-'], JSON.stringify(score)),
)
const events = pipe(['get', 'outputs', 'Watch', '-f', 'game.json', '--replay', 'inputs.json'])
const tape = 'walk.soundtrack.json'
await writeFile(
  join(project, tape),
  pipe(['create', 'soundtrack', '-f', 'river.music.json', '--with', '-'], events),
)
const plan = call(['inspect', 'soundtrack', '-f', tape])
assert.equal(plan.soundtrack.outputs, 3)
assert.deepEqual(
  plan.soundtrack.transitions.map((row) => row.output),
  [0, 2],
)
const receiver = 'monitor.meter.json'
await save(receiver, call(['create', 'meter', 'Monitor', '--cadence', 'recording', '--frequency', '10']))
const summary = []
for (const rate of [44100, 48000]) {
  const frames = rate * 2.5
  const decode =
    'aresample=' + rate + ',aformat=sample_fmts=flt:channel_layouts=stereo,atrim=end_sample=' + frames
  const samples = (name) => {
    const data = ffmpeg(['-i', files(name), '-af', decode, '-f', 'f32le', '-'])
    assert.equal(data.length, frames * 8)
    return (start, n) => ({
      sampleRate: rate,
      channels: [0, 1].map((c) =>
        Array.from({ length: n }, (_, i) => data.readFloatLE((i + start) * 8 + c * 4)),
      ),
    })
  }
  const wind = samples('wind'),
    water = samples('water')
  const fade = (direction, ms, length) =>
    'afade=t=' +
    direction +
    ':ss=' +
    (rate * ms) / 1000 +
    ':ns=' +
    (rate * length) / 1000 +
    ':curve=qsin'
  const filter = [
    '[0:a]' + decode + ',asplit=2[ridge][return]',
    '[ridge]' + fade('out', 370, 840) + '[a]',
    '[return]' + fade('in', 1600, 640) + '[b]',
    '[1:a]' + decode + ',' + fade('in', 370, 840) + ',' + fade('out', 1600, 640) + '[c]',
    '[a][b][c]amix=inputs=3:normalize=0[out]',
  ].join(';')
  const reference = ffmpeg([
    '-i',
    files('wind'),
    '-i',
    files('water'),
    '-filter_complex',
    filter,
    '-map',
    '[out]',
    '-f',
    'f32le',
    '-',
  ])
  assert.equal(reference.length, frames * 8)
  const actual = Buffer.alloc(reference.length)
  const cuts = [17011, 23987, 18899, 28571]
  let maxError = 0,
    sum = 0,
    power = 0,
    peak = 0,
    blocks = 0
  for (let offset = 0; offset < frames;) {
    const n = Math.min(cuts[blocks % cuts.length], frames - offset)
    const input = JSON.stringify({ water: water(offset, n), wind: wind(offset, n) })
    assert.ok(Buffer.byteLength(input) < 4 * 1024 * 1024)
    const { report, pcm } = call(
      ['mix', 'soundtrack', '-f', tape, '--sources', '-', '--start', String(offset)],
      input,
    )
    assert.deepEqual(
      [
        report.start,
        report.frames,
        report.overloads,
        report.clipped,
        pcm.sampleRate,
        pcm.channels.length,
      ],
      [offset, n, 0, 0, rate, 2],
    )
    let localPeak = 0
    for (let c = 0; c < 2; c++) {
      const row = pcm.channels[c]
      assert.equal(row.length, n)
      for (let i = 0; i < n; i++) {
        const at = (offset + i) * 8 + 4 * c
        const expected = reference.readFloatLE(at)
        const delta = Math.abs(row[i] - expected)
        actual.writeFloatLE(row[i], at)
        maxError = Math.max(delta, maxError)
        localPeak = Math.max(localPeak, Math.abs(row[i]))
        sum += delta * delta
        power += expected * expected
      }
    }
    assert.equal(localPeak, report.peak)
    peak = Math.max(peak, localPeak)
    blocks++
    offset += n
  }
  const relativeRms = Math.sqrt(sum / power)
  assert.ok(peak > 0.01 && peak < 1)
  assert.ok(maxError < 2e-7 && relativeRms < 1e-7, JSON.stringify({ rate, maxError, relativeRms }))
  const format = ['-f', 'f32le', '-ar', String(rate), '-ac', '2', '-i', '-']
  const stats = ffmpeg(
    [
      ...format,
      '-af',
      'asetnsamples=n=' +
        rate / 10 +
        ':p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-',
      '-f',
      'null',
      '-',
    ],
    reference,
  ).toString()
  const db = Array.from(stats.matchAll(/lavfi\.astats\.Overall\.RMS_level=([^\s]+)/g), (m) =>
    Number(m[1]),
  )
  assert.equal(db.length, 25)
  const replay = pipe(
    [
      'query',
      'meter',
      '-f',
      receiver,
      '--pcm',
      '-',
      '--encoding',
      'f32le',
      '--channels',
      '2',
      '--sample-rate',
      String(rate),
      '--emit',
      'replay',
    ],
    actual,
  )
  const readings = JSON.parse(replay)
  assert.equal(readings.length, db.length)
  let maxDbError = 0
  for (const [i, reading] of readings.entries()) {
    assert.equal(reading.at, (i + 1) / 10)
    maxDbError = Math.max(maxDbError, Math.abs(20 * Math.log10(reading.value.level) - db[i]))
  }
  assert.ok(maxDbError < 2e-6, String(maxDbError))
  const world = call(['replay', 'meter', '-f', receiver, '--replay', '-'], replay)
  assert.equal(world.state.values['Monitor.amplitude'], readings.at(-1).value.level)
  const wave = join(project, rate + '.wav')
  ffmpeg([...format, '-c:a', 'pcm_f32le', wave], actual)
  const decoded = ffmpeg(['-i', wave, '-f', 'f32le', '-'])
  assert.ok(decoded.equals(actual), 'WAV round trip changed the mixed samples')
  summary.push({
    rate,
    frames,
    blocks,
    channels: 2,
    peak,
    maxError,
    relativeRms,
    windows: db.length,
    maxDbError,
    wave,
  })
}
const result = { project, summary }
await writeFile(join(out, 'audio-mix.json'), JSON.stringify(result, null, 2) + '\n')
console.log(JSON.stringify(result, null, 2))
