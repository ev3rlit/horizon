import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  compileGame,
  frequency,
  game,
  ref,
  restoreGame,
} from '../packages/engine/src/composition/index.ts'
import {
  compileMeter,
  compileMotion,
  audioMeter,
  rms,
  verticalBody,
} from '../packages/engine/src/domains/index.ts'
import { normalized, accelerationRange, quantity } from '../packages/engine/src/units/index.ts'
import {
  atTick,
  bind,
  cadence,
  compileSignals,
  signals,
  remap,
} from '../packages/engine/src/signals/index.ts'
const out = process.env.OUT ?? 'artifacts/audio-motion'
await mkdir(out, { recursive: true })
const save = async (name, content) => {
  const file = join(out, name + '.json')
  await writeFile(file, JSON.stringify(content, null, 2) + '\n')
  return file
}
const ffmpeg = (source, ...output) =>
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', source, ...output], {
    maxBuffer: 32 * 1024 * 1024,
  })
const value = (result) => {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const meter = compileMeter(audioMeter('Field', cadence('recording', frequency(10)), rms()))
const physics = cadence('physics', frequency(60))
const start = 20000
const object = compileMotion(
  verticalBody('Stone', physics, {
    height: quantity('m', start),
    gravity: quantity('m/s2', 2),
    accepts: accelerationRange(0, 20),
  }),
)
const intensity = remap(atTick(physics, meter.amplitude), normalized(), accelerationRange(2, 20))
const linked = compileSignals(
  signals('Link', game(meter.entity, object.entity), bind(object.gravity, intensity)),
)
const sourceFile = await save('fall.signals', linked.ir)
const replay = compileGame(JSON.parse(JSON.stringify(linked.game.ir)))
const results = []
for (const [name, seconds] of [
  ['water', 40],
  ['wind', 55],
]) {
  const file = 'examples/studio/assets/field-audio/' + name + '.ogg'
  const info = JSON.parse(
    execFileSync(
      'ffprobe',
      [
        '-loglevel',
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
  assert.equal(rate, 48000)
  assert.equal(info.channels, 2)
  const pcm = ffmpeg(file, '-vn', '-f', 'f32le', '-')
  const frames = pcm.byteLength / 8
  assert.equal(frames, seconds * rate)
  const left = new Float32Array(frames),
    right = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    left[i] = pcm.readFloatLE(8 * i)
    right[i] = pcm.readFloatLE(8 * i + 4)
  }
  // Independent native audio analysis. FFmpeg prints the overall RMS level
  // in decibels for each 100 ms window, rounded to six decimal places.
  const stats = ffmpeg(
    file,
    '-af',
    'asetnsamples=n=4800:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-',
    '-f',
    'null',
    '-',
  ).toString()
  const db = [...stats.matchAll(/lavfi\.astats\.Overall\.RMS_level=([^\s]+)/g)].map((match) =>
    Number(match[1]),
  )
  assert.equal(db.length, seconds * 10)
  const { inputs, pending } = value(meter.read(rate, left, right))
  assert.equal(pending, 0)
  assert.equal(inputs.length, db.length)
  let maxDeltaDb = 0
  for (const [i, input] of inputs.entries()) {
    assert.equal(input.at, (i + 1) / 10)
    maxDeltaDb = Math.max(maxDeltaDb, Math.abs(20 * Math.log10(input.value.level) - db[i]))
  }
  assert.ok(maxDeltaDb <= 0.00000051, String(maxDeltaDb))
  const live = value(meter.stream(rate, 2))
  const batched = []
  let blocks = 0
  for (let i = 0; i < frames;) {
    const end = i + 1 + ((blocks * 137) % 2048)
    batched.push(...value(live.push(left.subarray(i, end), right.subarray(i, end))).inputs)
    i = end
    blocks++
  }
  assert.deepEqual(batched, inputs)
  const recording = await save(name + '.replay', batched)
  const run = replay.create({ inputs })
  run.advanceTo(seconds / 2 + 0.015)
  const resumed = restoreGame(JSON.parse(JSON.stringify(run.snapshot())))
  run.advanceTo(seconds)
  resumed.advanceTo(seconds)
  assert.deepEqual(resumed.snapshot(), run.snapshot())
  // Sum acceleration impulses times the remaining flight time. At a
  // simultaneous boundary, the scheduler reads the previous input.
  let velocity = 0,
    height = start,
    ffmpegHeight = start
  for (let i = 0; i < seconds * 10; i++) {
    const g = 2 + 18 * (i ? inputs[i - 1].value.level : 0)
    const independentG = 2 + 18 * (i ? 10 ** (db[i - 1] / 20) : 0)
    velocity -= g / 10
    height -= (g / 10) * (seconds - (i + 0.5) / 10)
    ffmpegHeight -= (independentG / 10) * (seconds - (i + 0.5) / 10)
  }
  const actualY = run.read(ref('Stone', 'height')),
    actualV = run.read(ref('Stone', 'velocity'))
  assert.ok(Math.abs(actualY - height) < 1e-7)
  assert.ok(Math.abs(actualV - velocity) < 1e-9)
  assert.ok(Math.abs(actualY - ffmpegHeight) < 0.0001)
  const inspected = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'scripts/inspect-game.ts',
        sourceFile,
        '--replay=' + recording,
        '--at=' + seconds + 's',
      ],
      { encoding: 'utf8' },
    ),
  )
  assert.equal(inspected.ok, true)
  assert.deepEqual(inspected.state, run.inspect())
  results.push({
    name,
    seconds,
    frames,
    blocks,
    inputs: inputs.length,
    maxDeltaDb,
    height: actualY,
    velocity: actualV,
    ffmpegHeight,
    difference: Math.abs(actualY - height),
    physicsSteps: seconds * 60,
  })
  run.dispose()
  resumed.dispose()
}
await save('comparison', results)
console.log(JSON.stringify(results, null, 2))
