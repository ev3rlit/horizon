// 04 only. Each build uses a fresh process and each first result uses a new
// Node process or Chrome instance. No source aliases or external chunks.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { arch, cpus, platform as os, release } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build, transform, version } from 'esbuild'
import { traceCalls } from './tree-shaking-clock.mjs'
import { importsOf } from './tree-shaking-build.mjs'

const script = fileURLToPath(import.meta.url)
const digest = (data) => createHash('sha256').update(data).digest('hex')
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const write = (file, value) => writeFileSync(file, JSON.stringify(value) + '\n')
const sequence = ['ABC', 'BCA', 'CAB', 'ABC', 'BCA']
const input = [0, Math.PI / 2, 3, -1]
const schema = "import {z} from 'zod'\nexport const inputs = {t:z.number()}\n"
const options = {
  format: 'esm',
  target: 'es2021',
  minify: true,
  treeShaking: true,
  metafile: true,
  sourcemap: false,
  bundle: true,
  write: false,
}
const limit = 120 * 60 * 1000

function unwrap(result) {
  assert.equal(result.ok, true, JSON.stringify(result.error))
  return result.value
}

// The entry is inside each actual installation, so imports take the same
// package-export resolution path during authoring and bundling.
async function prepare(directory, current) {
  writeFileSync(join(directory, 'inputs.js'), schema)
  const author = join(directory, 'author.mjs')
  writeFileSync(
    author,
    [
      "export * as operation from 'everlight-engine/operation'",
      "export { inputs } from './inputs.js'",
      current ? "export * as bundle from 'everlight-engine/bundle'" : '',
    ].join('\n'),
  )
  const { operation, inputs } = await import(pathToFileURL(author).href)
  const { t } = operation.inputs(inputs)
  const sine = operation.math.multiply(2, operation.math.sin(t))
  const vector = operation.vector.length(operation.vector.vec2(t, 4))
  const fields = { height: sine, label: 'model_vector_vec2' }
  const saved = (value) => unwrap(operation.compile(value, { inputs })).document
  return {
    sine: saved(sine),
    vector: saved(vector),
    height: saved(operation.fields(fields)),
    both: saved(operation.fields({ ...fields, distance: vector })),
  }
}

function original(doc) {
  return `import {compile,execute as run} from 'everlight-engine/operation'
import {inputs} from './inputs.js'
let cache
export function link(id) {
  if (id !== 'wave') throw Error(id)
  return cache ??= compile(${JSON.stringify(doc)}, {inputs})
}
export function execute(id,context) {
  const plan=link(id)
  return plan.ok?run(plan.value,context):plan
}`
}

// The same function runs without closures in Chrome and Node. The timestamp
// includes first load, first link, evaluation and checking the returned value.
async function evaluate({ url, source, input, fixture, batch, calibrate, trace }) {
  if (source) url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
  const tick = () => performance.now()
  const expected = input.map((t) => (fixture === 'vector' ? Math.hypot(t, 4) : 2 * Math.sin(t)))
  const start = tick()
  const { execute, link } = await import(url)
  let checksum = 0,
    count = 0
  function once() {
    const i = count++ % input.length
    const r = execute('wave', { inputs: { t: input[i] } })
    const field = fixture === 'height' || fixture === 'both'
    if (
      field &&
      (r.value?.label !== 'model_vector_vec2' ||
        'distance' in r.value !== (fixture === 'both') ||
        (fixture === 'both' &&
          (!Number.isFinite(r.value.distance) ||
            Math.abs(r.value.distance - Math.hypot(input[i], 4)) > 1e-12)))
    )
      throw Error('Incorrect vector revision ' + JSON.stringify(r))
    const value = field ? r.value.height : r.value
    if (!r.ok || !Number.isFinite(value) || Math.abs(value - expected[i]) > 1e-12)
      throw Error('Incorrect result ' + JSON.stringify(r))
    checksum += value
  }
  once()
  const first = tick() - start
  count = checksum = 0
  if (link('wave').value !== link('wave').value) throw Error('Repeated links must reuse a plan')
  if (trace) {
    for (let j = 0; j < 1000; j++) {
      console.timeStamp('empty')
      console.timeStamp('end')
    }
    for (let j = 0; j < 100; j++) once()
    for (let j = 0; j < 1000; j++) {
      console.timeStamp('call')
      once()
      console.timeStamp('end')
    }
    const expectedSum = (expected.reduce((sum, x) => sum + x, 0) * count) / input.length
    if (count !== 1100 || !Number.isFinite(checksum) || Math.abs(checksum - expectedSum) > 1e-8 * count)
      throw Error('Incorrect trace checksum')
    return { count, checksum }
  }
  let resolution = Infinity
  for (let i = 0; i < 25; i++) {
    const begin = tick()
    let end
    do end = tick()
    while (end === begin)
    resolution = Math.min(resolution, end - begin)
  }
  function sample(n) {
    const begin = tick()
    for (let j = 0; j < n; j++) once()
    return (tick() - begin) / n
  }
  function trials(n) {
    for (let j = 0; j < 100; j++) sample(n)
    const raw = Array.from({ length: 1000 }, () => sample(n))
    const p95 = raw.slice().sort((a, b) => a - b)[949]
    return { n, p95, zeros: raw.filter((x) => x === 0).length, raw }
  }
  if (calibrate) {
    for (let i = 0; i < 100; i++) once()
    batch = 1
    while (batch < 65536) {
      const elapsed = Array.from({ length: 7 }, () => sample(batch) * batch).sort((a, b) => a - b)[3]
      if (elapsed >= resolution * 100) break
      batch *= 2
    }
    if (batch === 65536) throw Error('Clock calibration failed')
    return { batch, resolution }
  }
  const individual = trials(1)
  const enough = individual.zeros === 0 && individual.p95 >= resolution * 2
  const grouped = batch > 1 ? trials(batch) : undefined
  const expectedSum = (expected.reduce((sum, value) => sum + value, 0) * count) / input.length
  if (!Number.isFinite(checksum) || Math.abs(checksum - expectedSum) > 1e-8 * count)
    throw Error('Incorrect checksum')
  return { first, resolution, individual, enough, grouped, count, checksum }
}

async function runtime(config) {
  const { out, fixture, batch, platform, calibrate } = config
  const file = join(out, 'app.mjs')
  const args = { input, fixture, batch, calibrate }
  if (platform === 'node') return evaluate({ ...args, url: pathToFileURL(file).href })
  const { chromium } = await import('playwright')
  const browser = await chromium.launch(
    process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : { channel: process.env.CHROME_CHANNEL || 'chrome' },
  )
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
    await page.route('**/*', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html>',
        headers: {
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
        },
      }),
    )
    await page.goto('http://127.0.0.1/')
    const params = { ...args, source: readFileSync(file, 'utf8') }
    const result = config.trace
      ? await traceCalls(page, evaluate, params)
      : await page.evaluate(evaluate, params)
    return { ...result, chrome: browser.version() }
  } finally {
    await browser.close()
  }
}

function worker(task, config) {
  const remaining = config.deadline - Date.now()
  assert.ok(remaining > 0, '04 exceeded its cumulative 120 minute budget')
  try {
    execFileSync(process.execPath, [script, task, JSON.stringify(config)], {
      timeout: remaining,
      stdio: ['ignore', 'inherit', 'pipe'],
    })
  } catch (error) {
    const log = join(config.out, task + '.log')
    writeFileSync(log, error.stderr ?? String(error))
    throw Error('Failed ' + task + '. See ' + log, { cause: error })
  }
  return read(join(config.out, task + '.json'))
}

async function compile(config) {
  const { dir, out, fixture, documents, platform, variant } = config
  const { operation, bundle, inputs } = await import(pathToFileURL(join(dir, 'author.mjs')).href)
  // Start the service before the timed region, without reading any build inputs.
  await transform('')
  const start = performance.now()
  const doc = read(documents)[fixture]
  let source, plan, registry
  if (variant === 'A') {
    unwrap(operation.compile(doc, { inputs }))
    source = original(doc)
  } else {
    registry = bundle.catalog()
    const part = unwrap(
      bundle.operation('wave', doc, { inputs, from: { module: './inputs.js', name: 'inputs' } }),
    )
    const mode = variant === 'B' ? 'full' : 'selected'
    plan = unwrap(bundle.plan(part, bundle.target({ platform, mode }), registry))
    const { entries } = unwrap(bundle.emit(plan))
    assert.equal(entries.length, 1)
    source = entries[0].contents
  }
  const generatedAt = performance.now()
  const { metafile, outputFiles } = await build({
    ...options,
    platform,
    absWorkingDir: dir,
    stdin: { contents: source, resolveDir: dir, sourcefile: 'deployment.mjs' },
    outfile: 'app.mjs',
  })
  const bundledAt = performance.now()
  assert.equal(outputFiles.length, 1)
  const [output] = Object.values(metafile.outputs)
  assert.deepEqual(output.imports, [])
  const contents = outputFiles[0].contents
  const files = Object.fromEntries(
    Object.entries(output.inputs).map(([name, row]) => [name, row.bytesInOutput]),
  )
  const artifact = {
    path: 'app.mjs',
    initial: true,
    bytes: contents.length,
    gzip9: gzipSync(contents, { level: 9 }).length,
    hash: digest(contents),
    imports: [],
    inputs: files,
  }
  writeFileSync(join(out, 'app.mjs'), contents)
  writeFileSync(join(out, 'deployment.mjs'), source)
  write(join(out, 'metafile.json'), metafile)
  write(join(out, 'build.json'), { artifact, report: plan?.report, assets: [], external: [] })
  const savedAt = performance.now()
  const batch = config.batch ?? worker('pilot', { ...config, calibrate: true }).batch
  const elapsed = worker('evaluate', { ...config, batch })
  // Keep profiler instrumentation out of first-load and build times. Use the same
  // separate clock for all browser cohorts, even if just one page returns zeroes.
  const timed = platform === 'browser' ? worker('trace', { ...config, trace: true }) : elapsed
  assert.equal(timed.chrome, elapsed.chrome)
  const reportStart = performance.now()
  let reportDigest
  if (plan) {
    const actual = importsOf(source)
    const trace = {},
      resolved = {}
    for (const [from, file] of Object.entries(metafile.inputs)) {
      for (const { original, path, kind } of file.imports) {
        if (original && !original.startsWith('.') && files[path] > 0)
          (trace[original] ??= []).push({ from, to: path, kind })
      }
    }
    const root = existsSync(join(dir, 'node_modules/everlight-engine/package.json'))
      ? 'node_modules/everlight-engine'
      : '../node_modules/everlight-engine'
    const manifest = read(join(dir, root, 'package.json'))
    const bindings = registry.providers.filter(({ entry, id, family }) => {
      const identifier = entry.module + '#' + entry.name
      const exported = manifest.exports[entry.module.replace('everlight-engine', '.')]
      const path = join(root, exported.import)
      resolved[entry.module] = family === 'port' ? path.replace('/bundle/', '/operation/') : path
      return (
        actual.names.has(identifier) &&
        (family !== 'port' || actual.properties.has(identifier + '#' + id))
      )
    })
    if (variant === 'B') assert.equal(bindings.length, registry.providers.length)
    if (variant === 'C') {
      const ports = ['model_vector_length', 'model_vector_vec2']
      assert.deepEqual(
        bindings.map((p) => p.id).sort(),
        fixture === 'vector' ? ports : fixture === 'both' ? ['math.sin', ...ports] : ['math.sin'],
      )
    }
    const report = unwrap(
      bundle.verify(plan, {
        fingerprint: plan.fingerprint,
        bindings: bindings.map(bundle.identity),
        executed: true,
        artifacts: [artifact],
        assets: [],
        external: [],
        trace,
        resolved,
      }),
    )
    write(join(out, 'verified.json'), report)
    reportDigest = report.digest
  }
  const verify = performance.now() - reportStart
  const buildMs = savedAt - start + verify
  const forbidden = Object.entries(files).filter(
    ([path, n]) =>
      n > 0 && /\/(?:mesh|surface|curve|geometry|modifier-mesh|kernels)(?:[./-])/.test(path),
  )
  return {
    variant,
    batch,
    buildMs,
    phases: {
      prepare: generatedAt - start,
      bundle: bundledAt - generatedAt,
      save: savedAt - bundledAt,
      verify,
    },
    first: elapsed.first,
    p95: timed.individual.p95,
    timer: timed.clock ?? 'performance.now',
    resolution: timed.resolution,
    emptyP95: timed.empty?.p95,
    nativeP95: elapsed.individual.p95,
    nativeZeros: elapsed.individual.zeros,
    nativeResolution: elapsed.resolution,
    nativeEnough: elapsed.enough,
    batchP95: elapsed.grouped?.p95,
    enough: timed.enough,
    chrome: elapsed.chrome,
    bytes: artifact.bytes,
    gzip9: artifact.gzip9,
    hash: artifact.hash,
    plan: plan?.fingerprint,
    reportDigest,
    forbidden,
  }
}

function summarize(samples, fixture, platform, gates) {
  const key = platform + '.' + fixture + '.'
  const cohorts = {}
  for (const variant of 'ABC') {
    const runs = samples.filter((s) => s.variant === variant)
    assert.equal(runs.length, sequence.length)
    const median = {}
    for (const metric of [
      'bytes',
      'gzip9',
      'buildMs',
      'first',
      'p95',
      'batchP95',
      'nativeP95',
      'nativeZeros',
      'emptyP95',
    ]) {
      const values = runs.map((r) => r[metric]).sort((a, b) => a - b)
      if (values.every(Number.isFinite))
        median[metric] = { min: values[0], median: values[2], max: values[4] }
    }
    const reproducible = ['hash', 'plan', 'reportDigest'].every(
      (k) => new Set(runs.map((r) => r[k])).size === 1,
    )
    gates[key + variant + '.reproducible'] = reproducible ? 1 : null
    cohorts[variant] = { metrics: median, enough: runs.every((r) => r.enough), reproducible }
  }
  const ratios = {}
  const med = (v, m) => cohorts[v].metrics[m].median
  for (const metric of Object.keys(cohorts.A.metrics)) {
    const a = med('A', metric),
      b = med('B', metric),
      c = med('C', metric)
    ratios[metric] = {
      BoverA: a > 0 ? b / a : null,
      CoverB: b > 0 ? c / b : null,
      CoverA: a > 0 ? c / a : null,
    }
  }
  if (fixture === 'sine') {
    for (const metric of ['bytes', 'gzip9']) {
      gates[key + metric + '.A'] = ratios[metric].CoverA
      gates[key + metric + '.B'] = ratios[metric].CoverB / 0.9
    }
    gates[key + 'forbidden'] = samples.some((s) => s.variant === 'C' && s.forbidden.length) ? null : 1
  }
  for (const [metric, maximum] of [
    ['buildMs', 1.2],
    ['first', 1.1],
    ['p95', 1.1],
  ]) {
    const ratio = ratios[metric].CoverA
    const measurable = metric !== 'p95' || (cohorts.A.enough && cohorts.C.enough)
    gates[key + metric] = ratio !== null && measurable ? ratio / maximum : null
  }
  return { cohorts, ratios, samples }
}

function progress(history, entry) {
  const previous = history.slice(0, -1).filter((r) => r.gates)
  const improved = Object.entries(entry.gates ?? {}).some(
    ([k, n]) => n !== null && n <= 1 && !previous.some((r) => r.gates[k] !== null && r.gates[k] <= 1),
  )
  const key = entry.primary
  const best = key ? Math.min(...previous.map((r) => r.gates[key]).filter(Number.isFinite)) : null
  const now = entry.gates?.[key]
  const reduction = Number.isFinite(now) && Number.isFinite(best) && best > 0 ? 1 - now / best : null
  return {
    improved,
    reduction,
    stagnant: entry.round !== 'A' && !improved && (reduction === null || reduction < 0.01),
  }
}

function reserve(folder, round, attempt) {
  const file = join(folder, 'history.json')
  const history = existsSync(file) ? read(file) : []
  const save = () => {
    const temp = file + '.' + process.pid
    write(temp, history)
    renameSync(temp, file)
  }
  const last = history.at(-1)
  const now = Date.now()
  const deadline = (history[0]?.started ?? now) + limit
  if (last && !last.finished) {
    try {
      process.kill(last.pid, 0)
      throw Error('04 measurement already in progress')
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
    last.error = 'Interrupted round'
    last.finished = now
    last.elapsedMs = now - history[0].started
    Object.assign(last, progress(history, last))
    if (last.stagnant && history.at(-2)?.stagnant) last.stop = 'two attempts without improvement'
    save()
  }
  assert.ok(now < deadline, '04 cumulative budget exhausted')
  assert.ok(!last?.stop, '04 stopped: ' + last?.stop)
  assert.ok(
    history.length === 0 ? round === 'A' : round === 'B' && attempt === history.length && attempt <= 4,
    'Expected A once, followed by B attempts 1–4 in order',
  )
  const primary = Object.entries(history.findLast((r) => r.gates)?.gates ?? {})
    .filter(([, n]) => n > 1)
    .sort((a, b) => b[1] - a[1])[0]?.[0]
  const label = round === 'A' ? 'A' : 'B' + attempt
  const entry = { round, label, started: now, pid: process.pid, primary }
  history.push(entry)
  const out = join(folder, label)
  mkdirSync(out)
  save()
  return {
    out,
    deadline,
    finish(gates, error) {
      entry.finished = Date.now()
      entry.elapsedMs = entry.finished - history[0].started
      if (error) entry.error = String(error.stack ?? error)
      if (gates) entry.gates = gates
      Object.assign(entry, progress(history, entry))
      if (entry.finished >= deadline) entry.stop = '120 minutes'
      else if (history.length === 5) entry.stop = 'four attempts'
      else if (entry.stagnant && last?.stagnant) entry.stop = 'two attempts without improvement'
      save()
      return entry
    },
  }
}

export async function measure({ baseline, consumer, round, attempt, out }) {
  const folder = join(out, 'measure')
  mkdirSync(folder, { recursive: true })
  const session = reserve(folder, round, Number(attempt))
  const scratch = []
  try {
    for (const dir of [baseline, consumer]) scratch.push(mkdtempSync(join(dir, '.measure-')))
    const docs = await prepare(scratch[0], false)
    assert.deepEqual(await prepare(scratch[1], true), docs)
    const documents = join(session.out, 'documents.json')
    write(documents, docs)
    writeFileSync(join(session.out, 'inputs.js'), schema)
    const environment = {
      os: os(),
      release: release(),
      arch: arch(),
      model: cpus()[0]?.model,
      node: process.version,
      esbuild: version,
      locks: [baseline, consumer].map((dir) => digest(readFileSync(join(dir, 'package-lock.json')))),
      options,
      input,
      sequence,
      clock: {
        node: 'performance.now',
        browser: 'Chrome TimeStamp (wall)',
        unit: 'ms',
        raw: 'performance.now',
      },
      protocol: digest(
        Buffer.concat(
          ['tree-shaking-measure.mjs', 'tree-shaking-clock.mjs'].map((file) =>
            readFileSync(join(import.meta.dirname, file)),
          ),
        ),
      ),
      documents: digest(readFileSync(documents)),
      schema: digest(schema),
    }
    if (os() === 'darwin')
      environment.power = execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' }).split('\n')[0]
    write(join(session.out, 'environment.json'), environment)
    const original = join(folder, 'A', 'environment.json')
    if (round === 'B' && existsSync(original)) {
      // The candidate package may change between attempts. Everything else,
      // including the original installation, must be held constant.
      const frozen = ({ locks, ...rest }) => ({ ...rest, baseline: locks[0] })
      assert.deepEqual(frozen(environment), frozen(read(original)), '04 environment drift')
    }
    const results = {},
      gates = {}
    for (const platform of ['node', 'browser']) {
      for (const fixture of ['sine', 'vector']) {
        const trials = join(session.out, platform, fixture)
        mkdirSync(trials, { recursive: true })
        const pilot = join(folder, 'A', platform, fixture, '1A', 'pilot.json')
        let batch = platform === 'node' ? 1 : existsSync(pilot) ? read(pilot).batch : undefined
        const samples = []
        for (const [index, order] of sequence.entries()) {
          for (const variant of order) {
            const dir = variant === 'A' ? scratch[0] : scratch[1]
            const out = join(trials, index + 1 + variant)
            mkdirSync(out)
            const config = {
              out,
              dir,
              documents,
              platform,
              fixture,
              variant,
              batch,
              deadline: session.deadline,
            }
            const data = worker('compile', config)
            batch = data.batch
            samples.push(data)
          }
        }
        if (platform === 'browser') {
          assert.equal(new Set(samples.map((r) => r.chrome)).size, 1)
          if (existsSync(pilot)) assert.equal(samples[0].chrome, read(pilot).chrome)
        }
        results[platform + '.' + fixture] = { batch, ...summarize(samples, fixture, platform, gates) }
      }
      const revisions = ['height', 'both', 'height'].map((fixture, index) => {
        const out = join(session.out, platform, 'revision-' + index)
        mkdirSync(out)
        return worker('compile', {
          dir: scratch[1],
          out,
          documents,
          platform,
          fixture,
          variant: 'C',
          batch: 1,
          deadline: session.deadline,
        })
      })
      results[platform + '.revisions'] = revisions
      const [before, added, restored] = revisions
      gates[platform + '.restore'] =
        before.hash === restored.hash && before.plan === restored.plan && added.hash !== before.hash
          ? 1
          : null
    }
    const status = session.finish(gates)
    const summary = {
      status,
      results,
      operationBudgetsMet: Object.values(gates).every((n) => n !== null && n <= 1),
    }
    write(join(session.out, 'summary.json'), summary)
    return summary
  } catch (error) {
    session.finish(undefined, error)
    throw error
  } finally {
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const [, , task, raw] = process.argv
  assert.ok(['compile', 'evaluate', 'pilot', 'trace'].includes(task))
  const config = JSON.parse(raw)
  write(
    join(config.out, task + '.json'),
    task === 'compile' ? await compile(config) : await runtime(config),
  )
}
