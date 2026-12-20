// The CLI accepts decoded samples only. These independent native tools are
// test oracles and never become command handlers or production dependencies.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { atTick, bind, remap } from '../../../src/engine/signals/index.ts'
import { normalized, accelerationRange } from '../../../src/engine/units/index.ts'
import { cli, processRun, root } from './process.js'

const out = join(root, 'artifacts/cli')
await mkdir(out, { recursive: true })
const project = await mkdtemp(join(out, 'field-audio-'))
const save = (name, doc) => writeFile(join(project, name), JSON.stringify(doc, null, 2) + '\n')
const call = (args, input) => cli([...args, '--project', project], 0, input).value
function forward(args, input) {
  const res = processRun([...args, '--project', project, '--pass-through'], input)
  assert.equal(res.status, 0, res.stderr || res.stdout)
  assert.equal(res.stderr, '')
  return res.stdout
}
function ffmpeg(path, ...args) {
  return execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', path, '-vn', ...args], {
    maxBuffer: 32 * 1024 * 1024,
  })
}

const start = 20000
const count = 10
for (const method of ['rms', 'peak']) {
  await save(
    method + '.meter.json',
    call([
      'create',
      'meter',
      'Field',
      '--cadence',
      'recording',
      '--frequency',
      String(count),
      '--analysis',
      method,
    ]),
  )
}
await save('height.json', call(['create', 'measure', '--unit', 'm', '--value', String(start)]))
await save('accepts.json', accelerationRange(0, 20))
await save(
  'fall.motion.json',
  call(
    [
      'create',
      'motion',
      'Stone',
      '--cadence',
      'physics',
      '--frequency',
      '60',
      '--height',
      'height.json',
      '--gravity',
      '-',
      '--accepts',
      'accepts.json',
    ],
    forward(['create', 'measure', '--unit', 'm/s2', '--value', '2']),
  ),
)
const music = ['meter', '-f', 'rms.meter.json']
const stone = ['motion', '-f', 'fall.motion.json']
const amplitude = call(['compile', ...music, '--emit', 'amplitude'])
const gravity = call(['compile', ...stone, '--emit', 'gravity'])
await save('gravity.inlet.json', gravity)
await save('levels.json', {
  from: { unit: 'normalized', min: 0, max: 1 },
  to: { unit: 'm/s2', min: 2, max: 20 },
})
const binding = call(
  ['connect', 'port', '--stdin', '--target', 'gravity.inlet.json', '--sample', '--remap', 'levels.json'],
  JSON.stringify(amplitude),
)
// Construct an independent reference through the typed SDK. Only the
// CLI declaration is forwarded to the rest of the recording experiment.
const driver = remap(atTick(gravity.clock, amplitude), normalized(), accelerationRange(2, 20))
assert.deepEqual(binding, bind(gravity, driver))
await save('binding.json', binding)
await save('field.wiring.json', call(['create', 'wiring', 'Link', '-f', 'binding.json']))
await save('music.game.json', call(['compile', ...music]))
const body = forward(['compile', ...stone, '--emit', 'entity'])
const combined = forward(['compose', 'game', '-f', 'music.game.json', '--with', '-'], body)
const linked = call(
  ['compile', 'wiring', '-f', 'field.wiring.json', '--game', '-', '--emit', 'signals'],
  combined,
)
assert.deepEqual(
  linked,
  call(['create', 'signals', 'Link', '-f', 'binding.json', '--game', '-'], combined),
)
await save('fall.signals.json', linked)
const results = []
for (const [name, seconds] of [
  ['water', 40],
  ['wind', 55],
]) {
  const file = join(root, 'assets/field-audio', name + '.ogg')
  const info = JSON.parse(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'a:0',
        '-show_entries',
        'stream=sample_rate,channels',
        '-of',
        'json',
        file,
      ],
      { encoding: 'utf8' },
    ),
  ).streams[0]
  const rate = Number(info.sample_rate)
  assert.deepEqual([rate, info.channels], [48000, 2])
  const frames = rate * seconds
  const bytes = ffmpeg(file, '-f', 'f32le', '-')
  assert.equal(bytes.byteLength, frames * 8)
  const audio = name + '.f32le'
  await writeFile(join(project, audio), bytes)
  try {
    const stats = ffmpeg(
      file,
      '-af',
      'asetnsamples=n=' + rate / count + ':p=0,astats=metadata=1:reset=1,ametadata=print:file=-',
      '-f',
      'null',
      '-',
    ).toString()
    const db = { rms: [], peak: [] }
    for (const [, key, value] of stats.matchAll(
      /lavfi\.astats\.Overall\.(RMS_level|Peak_level)=([^\s]+)/g,
    )) {
      db[key === 'RMS_level' ? 'rms' : 'peak'].push(value === '-inf' ? -Infinity : Number(value))
    }
    const maxDbError = {}
    const layout = [
      '--encoding',
      'f32le',
      '--sample-rate',
      String(rate),
      '--channels',
      String(info.channels),
    ]
    const replay = name + '.replay.json'
    for (const method of ['rms', 'peak']) {
      const read = ['query', 'meter', '-f', method + '.meter.json', ...layout]
      const page = call([...read, '--pcm', audio])
      const recorded = forward([...read, '--pcm', '-', '--emit', 'replay'], bytes)
      assert.deepEqual(JSON.parse(recorded), page.inputs)
      if (method === 'rms') await writeFile(join(project, replay), recorded)
      assert.deepEqual([page.frames, page.pending, page.inputs.length], [frames, 0, seconds * count])
      assert.equal(db[method].length, page.inputs.length)
      let max = 0
      for (const [i, entry] of page.inputs.entries()) {
        assert.equal(entry.at, (i + 1) / count)
        assert.equal(entry.event, 'amplitudeSample')
        assert.equal(entry.entity, 'Field')
        const actual = 20 * Math.log10(entry.value.level)
        const reference = db[method][i]
        if (reference !== actual) max = Math.max(max, Math.abs(reference - actual))
      }
      // astats logs the level rounded to six places in decibels.
      assert.ok(max <= 5.1e-7, name + ' ' + method + ' ' + max)
      maxDbError[method] = max
    }
    const source = ['-f', 'fall.signals.json', '--replay', replay]
    const elapsed = ['--at', seconds + 's']
    const state = call(['replay', 'signals', ...source, ...elapsed]).state
    const saved = forward(['create', 'snapshot', ...source, '--at', seconds / 2 + 0.015 + 's'])
    assert.deepEqual(call(['inspect', 'snapshot', '--stdin', ...elapsed], saved).state, state)
    assert.deepEqual(call(['inspect', 'entity', 'Stone', '--stdin', ...elapsed], saved).status.values, {
      height: state.values['Stone.height'],
      velocity: state.values['Stone.velocity'],
      gravity: state.values['Stone.gravity'],
    })
    // Independent constant-acceleration intervals using only FFmpeg RMS.
    // Inputs at an interval boundary become visible after its last physics tick.
    let height = start,
      velocity = 0
    for (let i = 0; i < db.rms.length; i++) {
      const g = 2 + (i === 0 ? 0 : 18 * 10 ** (db.rms[i - 1] / 20))
      height += velocity / count - (0.5 * g) / (count * count)
      velocity -= g / count
    }
    const dy = Math.abs(state.values['Stone.height'] - height)
    const dv = Math.abs(state.values['Stone.velocity'] - velocity)
    assert.ok(dy < 1e-4, name + ' height ' + dy)
    assert.ok(dv < 1e-5, name + ' velocity ' + dv)
    results.push({
      name,
      seconds,
      frames,
      bytes: bytes.length,
      channels: info.channels,
      rate,
      windows: db.rms.length,
      maxDbError,
      height: state.values['Stone.height'],
      velocity: state.values['Stone.velocity'],
      heightError: dy,
      velocityError: dv,
      restoredAt: seconds / 2 + 0.015,
    })
  } finally {
    await unlink(join(project, audio))
  }
}
const report = { project, results }
await save('report.json', report)
await writeFile(join(out, 'field-audio.json'), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 2))
