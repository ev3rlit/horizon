/** Exercise CLI inspection and delivery against a journal saved by another process. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { OutputJob, Stamp } from '@everlight/cinematic-production'
import { plate } from './production-source.js'

export function command(args: string[], error?: string) {
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      join(import.meta.dirname, '../../packages/cli/src/main.ts'),
      'cinematic',
      ...args,
    ],
    { encoding: 'utf8' },
  )
  assert.equal(result.status, error ? 1 : 0, result.stderr + result.stdout)
  const outcome = JSON.parse(result.stdout)
  if (error) assert.equal(outcome.error.code, 'cine.' + error)
  return outcome.value
}

export function editedOutput(root: string, journal: string, stamp: Stamp) {
  const jobFile = join(root, 'cut-job.json')
  const source = join(root, 'cut-plate.json')
  const destination = join(root, 'edited')
  const job: OutputJob = {
    schema: 'cinematic.job.1',
    scene: 'testScene',
    source: 'take7',
    revision: '7',
    api: 'baked-linear',
    view: 'primary',
    width: 2,
    height: 1,
    frameRange: [25, 28],
    samples: 1,
    cuts: [0, 26],
    destination,
    auxiliary: true,
  }
  writeFileSync(jobFile, JSON.stringify(job))
  writeFileSync(source, JSON.stringify(plate('take7', 0)))
  const render = [
    'render',
    '--job',
    jobFile,
    '--source',
    source,
    '--grant',
    'public1',
    '--out',
    destination,
  ]
  const args = [...render, '--input', journal]
  const inspect = command(['inspect', '--frame', '26', '--input', journal])
  assert.deepEqual(inspect.stamp, stamp)
  assert.deepEqual(
    inspect.placements.map((p: { frame: number }) => p.frame),
    [29, 26],
  )
  const result = command(args)
  assert.equal(result.written, 3)
  const manifest = JSON.parse(readFileSync(result.manifest, 'utf8'))
  assert.deepEqual(manifest.job.edit, { ...stamp, track: 'foreground' })
  assert.equal(command(['verify', '--manifest', result.manifest]).key, result.key)
  const wav = readFileSync(join(destination, 'audio.wav'))
  const rgb = spawnSync('ffmpeg', [
    '-loglevel',
    'error',
    '-start_number',
    '25',
    '-i',
    join(destination, 'frames/%04d.png'),
    '-pix_fmt',
    'rgb24',
    '-f',
    'rawvideo',
    'pipe:1',
  ])
  assert.equal(rgb.status, 0, rgb.stderr.toString())
  assert.equal(rgb.stdout.length, 18)
  const decoded = []
  for (const [offset, tick] of [25, 29, 30].entries()) {
    const aux = readFileSync(join(destination, 'frames', String(25 + offset).padStart(4, '0') + '.aux'))
    const start = aux.indexOf(10) + 1
    decoded.push({
      frame: 25 + offset,
      red: rgb.stdout[offset * 6],
      linear: aux.readFloatLE(start),
      id: aux.readUInt32LE(start + 32),
      left: wav.readInt16LE(44 + 8000 * offset),
    })
    assert.equal(aux.readFloatLE(start), Math.fround(tick / 72))
    assert.equal(aux.readUInt32LE(start + 32), tick + 1)
    assert.equal(rgb.stdout[offset * 6], Math.round(255 * (1.055 * (tick / 72) ** (1 / 2.4) - 0.055)))
    assert.equal(wav.readInt16LE(44 + 8000 * offset), tick + 1)
  }
  return { jobFile, job, render, args, decoded }
}
