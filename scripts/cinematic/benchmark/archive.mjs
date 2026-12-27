/** Preserve the unmodified browser records and calibration PNGs next to the decision.
 * Multiple repetitions can share exact PNG bytes. Disk paths never come from the trace. */
import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brotliCompressSync, brotliDecompressSync, constants, gunzipSync } from 'node:zlib'
import { PNG } from 'pngjs'
import { build } from 'esbuild'
import { budget, requests } from '../verify-measure.ts'
import { sha } from './decode.mjs'
import { region } from './colors.mjs'

export const order = Array.from({ length: budget.repeats }, (_, i) =>
  budget.apis.flatMap((api) =>
    budget.paths.map((path) => ({ api, path, rep: i + 1, run: [i + 1, api, path].join('-') })),
  ),
).flat()
const json = (file) => JSON.parse(readFileSync(file))
export function save(file, value) {
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
}
function identify(identities, profile) {
  const { pinned, locks, bundle, inputs, expected } = identities
  assert.equal(profile.pilot, false)
  assert.equal(profile.selection, undefined)
  assert.equal(profile.build, sha(JSON.stringify({ pinned, locks, bundle })))
  assert.equal(profile.source, sha(JSON.stringify({ inputs, expected })))
}
/** Check native driver, entrypoint and expected source/output bytes at publication. */
export async function checkInputs(identities) {
  const evidence = join(
    import.meta.dirname,
    '../../../docs/features/cinematic-engine/evidence/03-integrated',
  )
  const pinned = [
    'display.py',
    'instrument.ts',
    'work.ts',
    'play.entry.ts',
    'capture.entry.ts',
    'run.mjs',
    'output.mjs',
  ]
  assert.deepEqual(
    identities.pinned,
    pinned.map((name) => [name, sha(readFileSync(join(import.meta.dirname, name)))]),
  )
  assert.equal(identities.locks, sha(readFileSync('package-lock.json')))
  assert.equal(identities.inputs, sha(readFileSync(join(evidence, 'inputs.sha256'))))
  assert.deepEqual(
    identities.expected,
    budget.apis.map((api) => [api, sha(readFileSync(join(evidence, api + '-retake.json')))]),
  )
  const output = await build({
    entryPoints: [join(import.meta.dirname, 'work.ts')],
    bundle: true,
    format: 'esm',
    target: 'es2023',
    write: false,
  })
  assert.equal(identities.bundle, sha(output.outputFiles[0].contents))
}
function check(record, profile, target, previous) {
  const { meta, started, ended, data } = record
  assert.deepEqual(meta, {
    ...target,
    deviceGeneration: 1,
    build: profile.build,
    source: profile.source,
    seed: budget.seed,
  })
  if ('error' in record) {
    const end = Date.parse(record.stamp)
    assert(
      typeof record.error === 'string' && record.error && !data && end >= previous,
      'bad failure record',
    )
    return end
  }
  const start = Date.parse(started),
    end = Date.parse(ended)
  assert(start >= previous && start < end, 'runs overlap or clocks changed')
  assert.equal(data.loads[0][0], profile.bytes)
  assert.equal(data.rows.length, requests(meta.path).length)
  return end
}
function screenshots(record) {
  const { path } = record.meta
  return path === 'capture' ? [] : path === 'seek' ? [-1, 5, 99] : [-1, 2880]
}
export function validatePng(record, seq, bytes) {
  const shot = record.shots.find((t) => t.seq === seq)
  assert(shot)
  assert.equal(sha(bytes), shot.png)
  const { width, height, data } = PNG.sync.read(bytes)
  const pair = record.meta.path === 'pair'
  // Preserve nonconforming screenshots as evidence as well. The decoder
  // rejects a profile/marker mismatch independently from archive integrity.
  assert(width >= (pair ? 2088 : 1392) && height >= 616)
  if (width !== (pair ? 2088 : 1392) || height !== 616)
    assert(record.data.changes.length || record.data.initial.dpr !== 1 || record.data.final.dpr !== 1)
  let bits = 0
  for (let x = 0; x < 18; x++) {
    const at = 4 * (608 * width + x * 12 + 5)
    if (data[at] > 127) bits += 2 ** x
  }
  assert.equal(shot.marker, bits)
  const channel = (start, w, h) => sha(region({ data, width, height }, start, w, h))
  assert.equal(channel(0, 1392, 600), shot.main.digest)
  if (pair) assert.equal(channel(1392, 696, 300), shot.guest.digest)
  return shot.png
}
function failurePicture(bytes) {
  const { width, height } = PNG.sync.read(bytes)
  return { width, height, sha256: sha(bytes) }
}
/** Each slot has exactly one source, a complete log or a recorded exception. */
export function sources(from, stats) {
  let position = 0
  const entries = order.map((target) => {
    const { run } = target
    const log = join(from, run + '.json.gz'),
      failure = join(from, run + '-failed.json')
    assert.notEqual(existsSync(log), existsSync(failure), 'missing or ambiguous source ' + run)
    if (existsSync(failure)) return { target, file: failure, failed: true }
    const stat = stats[position++]
    assert.equal(stat?.run, run)
    return { target, file: log, sha256: stat.sha256 }
  })
  assert.equal(position, stats.length)
  return entries
}
async function pack(from, to) {
  const profile = json(join(from, 'profile.json')),
    identities = json(join(from, 'identities.json'))
  identify(identities, profile)
  await checkInputs(identities)
  const stats = json(join(from, 'runs.json'))
  const entries = sources(from, stats)
  mkdirSync(to)
  const runs = []
  let prior = Date.parse(profile.started)
  for (const { target, file, failed, sha256 } of entries) {
    const { run } = target
    const input = readFileSync(file)
    if (!failed) assert.equal(sha(input), sha256)
    const raw = failed ? input : gunzipSync(input)
    const record = JSON.parse(raw)
    assert.equal('error' in record, Boolean(failed))
    prior = check(record, profile, target, prior)
    const pictures = {}
    for (const seq of screenshots(record)) {
      const picture = join(from, run + '-' + seq + '.png')
      if (failed && !existsSync(picture)) continue
      const bytes = readFileSync(picture)
      const key = failed ? sha(bytes) : validatePng(record, seq, bytes)
      const file = join(to, key + '.png')
      if (!existsSync(file)) writeFileSync(file, bytes, { flag: 'wx' })
      else assert(readFileSync(file).equals(bytes))
      pictures[seq] = failed ? failurePicture(bytes) : key
    }
    if (failed) {
      writeFileSync(join(to, run + '-failed.json'), input, { flag: 'wx' })
      runs.push({ run, failed: true, original: sha(input), pictures })
      console.log(run, 'failed', record.stamp)
      continue
    }
    const packed = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } })
    assert(brotliDecompressSync(packed).equals(raw))
    writeFileSync(join(to, run + '.json.br'), packed, { flag: 'wx' })
    runs.push({ run, sha256: sha(raw), packed: sha(packed), original: sha(input), pictures })
    console.log(run, raw.length, packed.length)
  }
  save(join(to, 'manifest.json'), { profile, identities, runs })
}
export function* readArchive(dir) {
  const { profile, identities, runs } = json(join(dir, 'manifest.json'))
  identify(identities, profile)
  assert.deepEqual(
    runs.map((r) => r.run),
    order.map((r) => r.run),
  )
  let prior = Date.parse(profile.started)
  for (const [i, target] of order.entries()) {
    const { run } = target,
      row = runs[i]
    if (row.failed) {
      const input = readFileSync(join(dir, run + '-failed.json'))
      assert.equal(sha(input), row.original)
      const failure = JSON.parse(input)
      assert('error' in failure)
      prior = check(failure, profile, target, prior)
      for (const [seq, picture] of Object.entries(row.pictures)) {
        assert(screenshots(failure).includes(Number(seq)))
        assert(/^[a-f0-9]{64}$/.test(picture.sha256))
        assert.deepEqual(failurePicture(readFileSync(join(dir, picture.sha256 + '.png'))), picture)
      }
      yield failure
      continue
    }
    const packed = readFileSync(join(dir, run + '.json.br'))
    assert.equal(sha(packed), row.packed)
    const raw = brotliDecompressSync(packed)
    assert.equal(sha(raw), row.sha256)
    const record = JSON.parse(raw)
    prior = check(record, profile, target, prior)
    for (const seq of screenshots(record)) {
      const key = row.pictures[seq]
      assert(/^[a-f0-9]{64}$/.test(key))
      assert.equal(validatePng(record, seq, readFileSync(join(dir, key + '.png'))), key)
    }
    yield record
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await pack(...process.argv.slice(2))
