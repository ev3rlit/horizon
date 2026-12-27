// Portable copy of a completed 04 ledger. No browser or measurement entry point.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib'

const hash = (value) => createHash('sha256').update(value).digest('hex')
const json = (value) => JSON.stringify(value, null, 2) + '\n'
const read = (dir, file) => readFileSync(join(dir, file))
function write(dir, file, value) {
  const dest = join(dir, file)
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, value, { flag: 'wx' })
}
const compress = (buffer) =>
  brotliCompressSync(buffer, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } })

// The original measurement machine and output directory are local identifiers.
// Keep every other field, especially the original run digests and reserved slots.
function relocate(file, data, root) {
  if (file !== 'build.json' && !file.endsWith('/run.json')) return data
  const row = JSON.parse(data)
  const config = file === 'build.json' ? row : row.config
  config.machine = 'modeling-04-host-1'
  config.root = root
  return Buffer.from(JSON.stringify(row, null, file.startsWith('p4-volume/') ? 0 : 2) + '\n')
}

function pathCheck(file) {
  assert.match(file, /^(?:[a-zA-Z0-9-]+\/)*[a-zA-Z0-9-]+\.(?:json|png)$/)
}

// This batch ended at the baseline, with no candidate builds and no unused trial slots.
function inventory(files) {
  const required = ['build.json', 'p3-summary.json', 'p3-check-1/run.json']
  for (let n = 1; n <= 8; n++) {
    const trial = 'p3-trial-' + n
    required.push(trial + '/run.json', trial + '/capture/report.json')
    for (let tick = 0; tick <= 30; tick++) {
      const name = trial + '/capture/' + (n <= 4 ? 'B04' : 'B05') + '-' + tick
      required.push(name + '.png', name + '.json')
    }
  }
  for (let n = 1; n <= 6; n++)
    for (const name of ['run', 'facts', 'surface'])
      required.push('p4-volume/trial-' + n + '/' + name + '.json')
  for (const file of required) assert.ok(files[file], 'Missing evidence ' + file)
  for (const file of Object.keys(files)) pathCheck(file)
  assert.equal(Object.keys(files).filter((file) => file.endsWith('/run.json')).length, 15)
}

export function pack(root, archive) {
  const config = JSON.parse(read(root, 'build.json'))
  assert.equal(realpathSync(root), config.root)
  const input = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory())
    .map((e) => {
      assert.ok(e.isFile())
      return relative(root, join(e.parentPath, e.name))
    })
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  const files = {}
  const records = new Map()
  const frames = {}
  const surfaces = {}
  mkdirSync(archive)
  for (const file of input) {
    pathCheck(file)
    const original = read(root, file)
    if (file.endsWith('/run.json')) {
      const row = JSON.parse(original)
      assert.equal(row.status, 'complete')
      assert.deepEqual(
        row.config,
        file.startsWith('p4-volume/') ? { ...config, maxMs: 30000, maxRSS: 2 ** 30 } : config,
      )
    }
    const data = relocate(file, original, '<external>')
    const digest = hash(data)
    files[file] = digest
    if (file.endsWith('.png')) {
      if (!frames[digest]) {
        let name = 'frames/' + basename(file)
        if (Object.values(frames).includes(name))
          name = 'frames/' + file.split('/')[0] + '-' + basename(file)
        frames[digest] = name
        write(archive, name, data)
      }
    } else if (file.endsWith('/surface.json')) {
      if (!surfaces[digest]) {
        const name =
          'surface-' + JSON.parse(read(root, dirname(file) + '/facts.json')).spacing + '.json.br'
        assert.match(name, /^surface-0\.(125|0625)\.json\.br$/)
        surfaces[digest] = name
        write(archive, name, compress(data))
      }
    } else if (file === 'p3-summary.json') {
      write(archive, file, data)
    } else if (!records.has(digest)) {
      records.set(digest, data.toString('utf8'))
    }
  }
  inventory(files)
  assert.equal(Object.keys(surfaces).length, 2)
  write(archive, 'records.json.br', compress(JSON.stringify(Object.fromEntries(records))))
  write(archive, 'manifest.json', json({ build: config.build, frames, surfaces, files }))
}

export function restore(archive, target) {
  const { build, frames, surfaces, files } = JSON.parse(read(archive, 'manifest.json'))
  inventory(files)
  const records = JSON.parse(brotliDecompressSync(read(archive, 'records.json.br')))
  assert.equal(JSON.parse(records[files['build.json']]).build, build)
  mkdirSync(target)
  const root = realpathSync(target)
  for (const [file, digest] of Object.entries(files)) {
    assert.match(digest, /^[0-9a-f]{64}$/)
    let data
    if (file.endsWith('.png')) {
      assert.match(frames[digest], /^frames\/(?:p3-trial-[1-8]-)?B0[45]-\d+\.png$/)
      data = read(archive, frames[digest])
    } else if (file.endsWith('/surface.json')) {
      assert.match(surfaces[digest], /^surface-0\.(125|0625)\.json\.br$/)
      data = brotliDecompressSync(read(archive, surfaces[digest]))
    } else if (file === 'p3-summary.json') {
      data = read(archive, file)
    } else {
      data = Buffer.from(records[digest])
    }
    assert.equal(hash(data), digest, 'Changed evidence in ' + file)
    write(root, file, relocate(file, data, root))
  }
}

if (import.meta.main) {
  const [command, source, target, ...extra] = process.argv.slice(2)
  if (!source || !target || extra.length || !['--pack', '--restore'].includes(command))
    throw Error('archive-04.mjs --pack|--restore <source> <new directory>')
  if (command === '--pack') pack(realpathSync(source), target)
  else restore(source, target)
}
