// Serial 02 budget run. Only new, private temporary film bundles are discarded.
// Keep the first verified bundle and compare each subsequent publication to it.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpus, totalmem } from 'node:os'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { budget, names, read } from './metrics.mjs'

const [out, referenceDir, monitor, stop] = process.argv.slice(2)
const { machine } = read('criteria')
assert.equal(cpus().length, machine.cores)
assert.equal(totalmem(), machine.ramGiB * 2 ** 30)
assert.equal(process.platform + '/' + process.arch, machine.arch)
assert.equal(process.version, machine.node)
const trial = fileURLToPath(new URL('./budget-trial.mjs', import.meta.url))
const dir = resolve(out, 'cpu')
const masters = resolve(out, 'masters')
mkdirSync(dir, { recursive: true })
mkdirSync(masters, { recursive: true })
const deadline = stop ? Date.parse(stop) : Infinity
const json = (path) => JSON.parse(readFileSync(path))
const metadata = {
  system: execFileSync('sw_vers', { encoding: 'utf8' }).trim(),
  processor: cpus()[0].model,
  logical: cpus().length,
  memory: totalmem(),
  platform: process.platform,
  architecture: process.arch,
  node: process.version,
  v8: process.versions.v8,
  compiler: execFileSync('clang++', ['--version'], { encoding: 'utf8' }).trim(),
  precision: 'f64',
  workers: machine.workers,
}
assert.equal(metadata.processor, machine.cpu)
const environment = join(dir, 'environment.json')
if (!existsSync(environment))
  writeFileSync(environment, JSON.stringify(metadata, null, 2) + '\n', { flag: 'wx' })
assert.deepEqual(json(environment), metadata)
for (let round = 0; round < budget.warmup + budget.runs; round++) {
  for (const name of names.slice(0, 3)) {
    const key = round + '-' + name
    const row = join(dir, key + '.json')
    const trace = join(dir, key + '.csv.gz')
    const master = join(masters, name)
    if (existsSync(trace) && existsSync(row)) {
      assert.deepEqual(json(row).publication, json(join(master, 'result.json')))
      continue
    }
    assert(!existsSync(row) && !existsSync(trace))
    assert(Date.now() + 1000 * budget.fullTimeoutS < deadline, 'Insufficient time for another trial')
    const work = mkdtempSync(resolve(out, key + '-'))
    const film = join(work, 'film')
    const csv = join(work, 'rss.csv')
    const result = join(work, 'trial.json')
    mkdirSync(film)
    console.log(new Date().toISOString(), key, work)
    const run = spawnSync(
      monitor,
      [
        String(budget.fullTimeoutS),
        csv,
        process.execPath,
        '--import',
        'tsx',
        trial,
        name,
        film,
        result,
        referenceDir,
      ],
      {
        stdio: 'inherit',
        env: { ...process.env, TMPDIR: work, TSX_DISABLE_CACHE: '1' },
      },
    )
    const raw = readFileSync(csv)
    if (run.status !== 0) {
      writeFileSync(join(dir, key + '.failed.csv.gz'), gzipSync(raw), { flag: 'wx' })
      throw run.error ?? Error('Trial stopped ' + key + ' ' + (run.status ?? run.signal))
    }
    const record = json(result)
    assert.equal(record.name, name)
    assert.deepEqual(record.publication, json(join(film, 'result.json')))
    assert(raw.length > 1000 && record.rss.length > 5)
    if (!existsSync(master)) renameSync(film, master)
    assert.deepEqual(record.publication, json(join(master, 'result.json')))
    writeFileSync(trace, gzipSync(raw, { level: 9 }), { flag: 'wx' })
    renameSync(result, row)
    rmSync(work, { recursive: true })
  }
}
