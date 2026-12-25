import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const pkg = fileURLToPath(new URL('../', import.meta.url))
const root = fileURLToPath(new URL('../../../', import.meta.url))
async function bundle(installed) {
  const here = installed ?? pkg
  const result = await build({
    absWorkingDir: here,
    stdin: {
      resolveDir: here,
      contents:
        "export { soundscapeCli } from './examples/soundscape.mjs';export { compileAudioGraph, connectAudio } from 'everlight-engine/audio'",
    },
    bundle: true,
    write: false,
    metafile: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'Audition',
    target: 'es2023',
    ...(installed
      ? {}
      : {
          alias: {
            'everlight-engine/audio': '../../src/engine/audio/index.ts',
            '@everlight/cli': './src/index.ts',
            '@everlight/cli/cli': './src/cli.ts',
            '@everlight/cli/audio': './src/audio.ts',
          },
        }),
  })
  const files = Object.keys(result.metafile.inputs)
  if (installed) assert.ok(files.includes('dist/audio.mjs'))
  for (const file of files) assert.doesNotMatch(file, /\/(react(-dom)?|three|studio|electron)\//)
  return result.outputFiles[0].text
}

// A PCM16 mono loop at exactly half scale. Native PCM decoding and scheduling
// are exercised without any physical output device.
function tone() {
  const n = 512
  const wav = Buffer.alloc(44 + n * 2)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(48000, 24)
  wav.writeUInt32LE(96000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) wav.writeInt16LE(16384, 44 + 2 * i)
  return wav.toString('base64')
}

export async function verifyBrowserAudio(installed) {
  const source = await bundle(installed)
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : { channel: 'chrome' }),
    headless: true,
    chromiumSandbox: true,
    args: ['--disable-background-networking'],
  })
  try {
    const page = await browser.newPage()
    await page.context().setOffline(true)
    await page.addScriptTag({ content: source })
    const examples = join(installed ?? pkg, 'examples')
    const field = async (name) =>
      (await readFile(join(root, 'examples/studio/assets/field-audio', name + '.ogg'))).toString(
        'base64',
      )
    const result = await page.evaluate(testSignal, {
      graph: await readFile(join(examples, 'valley.audioGraph.yaml'), 'utf8'),
      levels: await readFile(join(examples, 'valley.levels.yaml'), 'utf8'),
      wind: await field('wind'),
      water: await field('water'),
      tone: tone(),
    })
    assert.ok(Math.abs(result.pulse.unit - 0.5) < 1 / 32768)
    const expected = [0, 0.2, 0.6, 0.8, 0.8, 0.8]
    for (const [i, value] of result.pulse.levels.entries())
      assert.ok(Math.abs(value - result.pulse.unit * expected[i]) < 1e-6, JSON.stringify(result.pulse))
    assert.equal(result.fade.engineError, 0)
    assert.equal(result.fade.tail, 0)
    assert.ok(result.pulse.smoothed > 0.2 && result.pulse.smoothed < 0.3)
    assert.equal(result.pulse.updates, 3)
    assert.equal(result.valley.channels, 2)
    assert.equal(result.valley.frames, 32768)
    assert.ok(result.valley.peak > 0.001)
    assert.ok(result.valley.error < 1e-6, JSON.stringify(result))
    assert.equal(result.valley.tail, 0)
    assert.equal(result.valley.overloads, 0)
    assert.deepEqual(result.missing, ['audio.asset', ['parts', 1, 'input', 'asset']])
    assert.deepEqual(result.nyquist, ['audio.frequency', ['parts', 0, 'parts', 0, 'stages', 0, 'value']])
    return { version: browser.version(), ...result }
  } finally {
    await browser.close()
  }
}

async function testSignal(data) {
  const buffer = (s) => Uint8Array.from(atob(s), (v) => v.charCodeAt(0)).buffer
  const clips = new Map([
    ['tone', buffer(data.tone)],
    ['wind', buffer(data.wind)],
    ['water', buffer(data.water)],
  ])
  const pulse = {
    kind: 'audioGraph',
    version: 1,
    id: 'Pulse',
    parts: [
      {
        kind: 'bus',
        id: 'tone',
        input: { kind: 'sampleSource', asset: 'tone', loop: true },
        stages: [
          {
            kind: 'gain',
            value: {
              kind: 'control',
              id: 'level',
              range: { unit: 'normalized', min: 0, max: 1 },
              tau: 0.002,
            },
          },
        ],
      },
      {
        kind: 'speaker',
        id: 'main',
        input: { kind: 'mix', inputs: ['tone'] },
        gain: 0.8,
        attack: 0.001,
        release: 0.003,
      },
    ],
  }
  const changes = [
    { at: 0.005, controls: { level: 0.75 }, immediate: true },
    { at: 0.009, controls: { level: 0.5 } },
    { at: 0.014, controls: { level: 1 }, immediate: true },
  ]
  const docs = new Map([
    ['pulse.json', JSON.stringify(pulse)],
    ['changes.json', JSON.stringify(changes)],
    ['level.json', '{"level":0.25}'],
    ['valley.yaml', data.graph],
    ['levels.yaml', data.levels],
  ])
  const cli = Audition.soundscapeCli(docs, clips)
  async function call(args, ok = true) {
    const res = await cli([...args, '--json', '--read-only'])
    if (res.code !== (ok ? 0 : 1) || res.stderr) throw Error((res.stderr || res.stdout).slice(0, 1000))
    return JSON.parse(res.stdout)
  }
  const render = ['render', 'soundscape']
  const times = [
    ...render,
    '-f',
    'pulse.json',
    '--input',
    'level.json',
    '--updates',
    'changes.json',
    '--at',
    '2ms',
    '--frames',
    '1024',
    '--channels',
    '1',
    '--emit',
    'render',
  ]
  const { pcm, report } = (await call(times)).value
  const samples = pcm.channels[0]
  const faded = (await call([...times, '--fade-at', '15ms'])).value.pcm.channels[0]
  // Independently compare the CLI, public engine, and two native amplitude
  // envelopes. A scheduled ramp must not change samples before its start.
  async function reference(mode) {
    const ctx = new OfflineAudioContext(1, 1024, 48000)
    const tone = await ctx.decodeAudioData(clips.get('tone').slice(0))
    if (mode === 'engine') {
      function success(r) {
        if (!r.ok) throw Error(JSON.stringify(r.error))
        return r.value
      }
      const player = success(Audition.connectAudio(Audition.compileAudioGraph(pulse), ctx, { tone }))
      try {
        success(player.start({ level: 0.25 }, 0.002))
        for (const { controls, at, immediate } of changes)
          success(player.update(controls, at, immediate))
        success(player.fade(0.015))
        return (await ctx.startRendering()).getChannelData(0)
      } finally {
        success(player.close())
      }
    }
    const source = ctx.createBufferSource()
    source.buffer = tone
    source.loop = true
    const amp = ctx.createGain(),
      master = ctx.createGain()
    amp.gain.setValueAtTime(0.25, 0.002)
    amp.gain.setValueAtTime(0.75, 0.005)
    amp.gain.setTargetAtTime(0.5, 0.009, 0.002)
    amp.gain.setValueAtTime(1, 0.014)
    master.gain.value = 0
    master.gain.setValueAtTime(0, 0.002)
    master.gain.linearRampToValueAtTime(0.8, 0.003)
    if (mode === 'hold') master.gain.cancelAndHoldAtTime(0.015)
    else master.gain.setValueAtTime(0.8, 0.015)
    master.gain.linearRampToValueAtTime(0, 0.018)
    source.connect(amp).connect(master).connect(ctx.destination)
    source.start(0.002)
    source.stop(0.018)
    return (await ctx.startRendering()).getChannelData(0)
  }
  const direct = await reference('engine'),
    held = await reference('hold'),
    anchored = await reference('anchor')
  const maximum = (a, b) => a.reduce((acc, x, i) => Math.max(acc, Math.abs(x - b[i])), 0)
  const fade = {
    engineError: maximum(faded, direct),
    nativeHoldError: maximum(faded, held),
    anchorError: maximum(faded, anchored),
    beforeFade: maximum(faded.slice(0, 720), samples),
    preFadeChanges: faded.slice(0, 720).filter((x, i) => Math.abs(x - samples[i]) > 1e-6).length,
    at4ms: [samples[192], faded[192]],
    tail: faded[960],
  }

  const unit = (
    await new OfflineAudioContext(1, 1024, 48000).decodeAudioData(clips.get('tone').slice(0))
  ).getChannelData(0)[0]
  const levels = [48, 192, 320, 704, 792, 960].map((i) => samples[i])
  const args = [
    ...render,
    '-f',
    'valley.yaml',
    '--input',
    'levels.yaml',
    '--frames',
    '32768',
    '--fade-at',
    '580ms',
    '--fade-duration',
    '80ms',
  ]
  const request = await call([...args, '--emit-command'])
  docs.set('audition.json', JSON.stringify(request))
  const actual = (await call(['--request', 'audition.json'])).value
  const full = (await call([...args, '--emit', 'pcm'])).value
  const ref = new OfflineAudioContext(2, 32768, 48000)
  const master = ref.createGain()
  master.gain.value = 0
  master.gain.setValueAtTime(0, 0)
  master.gain.linearRampToValueAtTime(0.84, 0.6)
  master.gain.cancelAndHoldAtTime(0.58)
  master.gain.linearRampToValueAtTime(0, 0.66)
  master.connect(ref.destination)
  for (const [name, frequency, pan, volume] of [
    ['wind', 4000, 0, 0.4],
    ['water', 2150, -0.33, 0.7],
  ]) {
    const source = ref.createBufferSource()
    source.buffer = await ref.decodeAudioData(clips.get(name).slice(0))
    source.loop = true
    const filter = ref.createBiquadFilter(),
      stereo = ref.createStereoPanner(),
      gain = ref.createGain()
    filter.type = 'lowpass'
    filter.Q.value = -3
    filter.frequency.setValueAtTime(frequency, 0)
    stereo.pan.setValueAtTime(pan, 0)
    gain.gain.setValueAtTime(volume, 0)
    source.connect(filter).connect(stereo).connect(gain).connect(master)
    source.start(0)
    source.stop(0.66)
  }
  const expected = await ref.startRendering()
  let error = 0,
    tail = 0,
    peak = 0
  for (let c = 0; c < 2; c++) {
    const row = expected.getChannelData(c)
    if (row.length !== full.channels[c].length) throw Error('Length mismatch')
    for (let i = 0; i < row.length; i++) {
      const x = full.channels[c][i]
      error = Math.max(error, Math.abs(row[i] - x))
      peak = Math.max(peak, Math.abs(x))
      if (i >= 32000) tail = Math.max(tail, Math.abs(x))
    }
  }
  if (peak !== actual.peak) throw Error('Peak mismatch')
  const rejection = async (words) => {
    const bad = await call(words, false)
    return [bad.error.code, bad.locations?.[0].source]
  }
  const nyquist = await rejection([...args, '--sample-rate', '16000'])
  clips.delete('water')
  const missing = await rejection(args)
  return {
    fade,
    pulse: { unit, levels, smoothed: samples[528], updates: report.updates },
    valley: { ...actual, error, tail },
    nyquist,
    missing,
  }
}
