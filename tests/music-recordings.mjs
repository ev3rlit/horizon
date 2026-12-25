import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  compileGame,
  emit,
  entity,
  event,
  frequency,
  game,
  ref,
  seconds,
  when,
} from '../packages/engine/src/composition/index.ts'
import {
  music,
  stem,
  crossfade,
  onOutput,
  soundtrack,
  compileSoundtrack,
  pcm,
} from '../packages/engine/src/audio/index.ts'
import { audioMeter, compileMeter, rms } from '../packages/engine/src/domains/index.ts'
import { cadence } from '../packages/engine/src/signals/index.ts'

const out = process.env.OUT ?? 'artifacts/music'
await mkdir(out, { recursive: true })
const value = (r) => {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const audio = (name) => 'examples/studio/assets/field-audio/' + name + '.ogg'
const ffmpeg = (args, input) =>
  execFileSync('ffmpeg', ['-hide_banner', '-v', 'error', '-nostdin', ...args], {
    input,
    maxBuffer: 32 * 1024 * 1024,
  })
const run = compileGame(
  game(entity('Crossing', when(event('arrive'), emit('river')), when(event('depart'), emit('ridge')))),
).create()
const song = music(
  'Foothills',
  stem('wind'),
  stem('water'),
  onOutput('river', crossfade('water', seconds(2)), 'Crossing'),
  onOutput('ridge', crossfade('wind', seconds(5)), 'Crossing'),
)
run.advanceTo(1)
const enter = run.send('arrive')
run.advanceTo(1.625)
const repeat = run.send('arrive')
run.advanceTo(3.5)
const exit = run.send('depart')
const score = compileSoundtrack(soundtrack(song, enter, repeat, exit))
assert.deepEqual(
  score.transitions.map((t) => t.output),
  [0, 2],
)
await writeFile(join(out, 'foothills.soundtrack.json'), JSON.stringify(score.ir, null, 2) + '\n')

const meter = compileMeter(audioMeter('Listen', cadence('recording', frequency(10)), rms()))
const result = []
for (const rate of [44100, 48000]) {
  const frames = rate * 9
  const decode =
    'aresample=' + rate + ',aformat=sample_fmts=flt:channel_layouts=stereo,atrim=end_sample=' + frames
  const source = (name) => {
    const data = ffmpeg(['-i', audio(name), '-af', decode, '-f', 'f32le', '-'])
    assert.equal(data.length, frames * 8)
    return [0, 1].map((c) =>
      Float32Array.from({ length: frames }, (_, i) => data.readFloatLE(i * 8 + c * 4)),
    )
  }
  const wind = source('wind'),
    water = source('water')
  // The oracle starts from the files and uses only FFmpeg filters. The
  // first and last copies of the wind never overlap with one another.
  const chain = [
    '[0:a]' + decode + ',asplit=2[before][after]',
    '[before]afade=t=out:ss=' + rate + ':ns=' + 2 * rate + ':curve=qsin[a]',
    '[after]afade=t=in:ss=' + 3.5 * rate + ':ns=' + 5 * rate + ':curve=qsin[b]',
    '[1:a]' +
      decode +
      ',afade=t=in:ss=' +
      rate +
      ':ns=' +
      2 * rate +
      ':curve=qsin,afade=t=out:ss=' +
      3.5 * rate +
      ':ns=' +
      5 * rate +
      ':curve=qsin[c]',
    '[a][b][c]amix=inputs=3:normalize=0[out]',
  ].join(';')
  const oracle = ffmpeg([
    '-i',
    audio('wind'),
    '-i',
    audio('water'),
    '-filter_complex',
    chain,
    '-map',
    '[out]',
    '-f',
    'f32le',
    '-',
  ])
  assert.equal(oracle.length, frames * 8)
  function render(sizes) {
    const mixed = [new Float32Array(frames), new Float32Array(frames)]
    let blocks = 0,
      peak = 0
    for (let start = 0; start < frames;) {
      const end = Math.min(start + sizes[blocks % sizes.length], frames)
      const chunk = (channels) => pcm(rate, ...channels.map((p) => p.subarray(start, end)))
      const info = value(score.mixInto(start, { wind: chunk(wind), water: chunk(water) }, chunk(mixed)))
      assert.equal(info.overloads, 0)
      peak = Math.max(peak, info.peak)
      start += info.frames
      blocks++
    }
    return { mixed, blocks, peak }
  }
  const { mixed, blocks, peak } = render([128, 313, 1, 777, 667, 2039])
  assert.deepEqual(render([65536]).mixed, mixed)
  const actual = Buffer.alloc(oracle.length)
  let maxError = 0,
    squares = 0,
    referencePower = 0
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < 2; c++) {
      const offset = i * 8 + c * 4
      const expected = oracle.readFloatLE(offset)
      const delta = Math.abs(mixed[c][i] - expected)
      squares += delta * delta
      referencePower += expected * expected
      if (delta > maxError) maxError = delta
      actual.writeFloatLE(mixed[c][i], offset)
    }
  const relativeRms = Math.sqrt(squares / referencePower)
  console.log({ rate, frames, blocks, peak, maxError, relativeRms })
  assert.ok(peak > 0.01 && peak < 1)
  assert.ok(maxError < 2e-7 && relativeRms < 1e-7)
  const { inputs, pending } = value(meter.read(rate, ...mixed))
  assert.equal(inputs.length, 90)
  assert.equal(pending, 0)
  const windows = ffmpeg(
    [
      '-f',
      'f32le',
      '-ar',
      String(rate),
      '-ac',
      '2',
      '-i',
      '-',
      '-af',
      'asetnsamples=n=' +
        rate / 10 +
        ':p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-',
      '-f',
      'null',
      '-',
    ],
    oracle,
  ).toString()
  const rmsDb = Array.from(windows.matchAll(/lavfi\.astats\.Overall\.RMS_level=([^\s]+)/g), (m) =>
    Number(m[1]),
  )
  assert.equal(rmsDb.length, inputs.length)
  const listener = compileGame(game(meter.entity)).create({ inputs })
  let maxDbError = 0
  for (const [i, db] of rmsDb.entries()) {
    listener.advanceTo((i + 1) / 10)
    const level = listener.read(ref('Listen', 'amplitude'))
    maxDbError = Math.max(maxDbError, Math.abs(db - 20 * Math.log10(level)))
  }
  assert.ok(maxDbError < 0.000002, String(maxDbError))
  ffmpeg(
    [
      '-f',
      'f32le',
      '-ar',
      String(rate),
      '-ac',
      '2',
      '-i',
      '-',
      '-c:a',
      'pcm_f32le',
      '-y',
      join(out, 'foothills-' + rate + '.wav'),
    ],
    actual,
  )
  result.push({ rate, frames, blocks, peak, maxError, relativeRms, windows: inputs.length, maxDbError })
}
await writeFile(join(out, 'comparison.json'), JSON.stringify(result, null, 2) + '\n')
console.log('PASS two stereo recordings, sample-wise FFmpeg comparison and 180 ECS meter readings')
