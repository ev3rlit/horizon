// Archive an already completed B01 batch. Never start a browser or overwrite an earlier batch.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [, , source, destination] = process.argv
if (!source || !destination) throw Error('archive.mjs <original directory> <new directory>')

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const json = (value) => JSON.stringify(value, null, 2) + '\n'
const names = readdirSync(source).filter((name) => /^(webgl2|webgpu)-\d+$/.test(name))
assert.deepEqual(names.sort(), ['webgl2-1', 'webgl2-2', 'webgl2-3', 'webgpu-1', 'webgpu-2', 'webgpu-3'])
const files = new Map()
const frames = new Map()
const runs = []
const summary = readFileSync(join(source, 'summary.json'))
let config
for (const name of names) {
  const data = readFileSync(join(source, name, 'run.json'))
  const { samples, config: fixed, ...report } = JSON.parse(data)
  config ??= fixed
  assert.deepEqual(fixed, config, name + ' changed inputs or host')
  assert.equal(report.status, 'complete')
  assert.equal(report.lastConfirmed, 30)
  assert.equal(report.api, name.split('-')[0])
  assert.equal(samples.length, 31)
  for (const [revision, sample] of samples.entries()) {
    assert.equal(sample.image, revision + '.png')
    assert.equal(sample.revision, revision)
    assert.equal(sample.display.displayed, revision)
    const bytes = readFileSync(join(source, name, sample.image))
    const digest = hash(bytes)
    // Share only byte-for-byte identical captures. Keep variants if two devices differ.
    if (!frames.has(digest)) {
      const file =
        'frames/' + revision + (files.has('frames/' + revision + '.png') ? '-' + name : '') + '.png'
      files.set(file, bytes)
      frames.set(digest, file)
    }
    sample.image = frames.get(digest)
    assert.ok(bytes.equals(files.get(sample.image)))
  }
  // Preserve all numbers as JSON doubles and keep one complete observation per line.
  const contents =
    json(report).trimEnd().slice(0, -2) +
    ',\n  "samples": [\n' +
    samples.map((s) => '    ' + JSON.stringify(s)).join(',\n') +
    '\n  ]\n}\n'
  assert.deepEqual(JSON.parse(contents), { ...report, samples })
  files.set(name + '.json', contents)
  runs.push({ id: name, stamp: report.stamp, originalSha256: hash(data), sha256: hash(contents) })
}
runs.sort((a, b) => a.stamp.localeCompare(b.stamp))
const configuration = json({ ...config, machine: 'B01-host-1' })
files.set('config.json', configuration)
files.set('summary.json', summary)
files.set(
  'manifest.json',
  json({
    configSha256: hash(configuration),
    summarySha256: hash(summary),
    runs,
    frames: Object.fromEntries([...frames].map(([digest, file]) => [file, digest])),
  }),
)
mkdirSync(destination)
mkdirSync(join(destination, 'frames'))
for (const [file, contents] of files) writeFileSync(join(destination, file), contents, { flag: 'wx' })
console.log({ order: runs.map((run) => run.id), captures: 31 * runs.length, images: frames.size })
