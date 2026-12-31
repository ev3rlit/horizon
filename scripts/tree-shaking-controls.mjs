// Complement the installed operation protocol with the subpath pairs, source
// builds, the independent relay and the offline example. Never overwrite a round.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'
import { build, transform } from 'esbuild'
import { buildDeployment, entryMetrics } from './tree-shaking-build.mjs'
import { pairs, checkPath, pathEntry } from './tree-shaking-paths.mjs'
import { out, consumer } from './tree-shaking-install.mjs'

const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const save = (file, x) => writeFileSync(file, JSON.stringify(x) + '\n')
const digest = (b) => createHash('sha256').update(b).digest('hex')
const script = (file) => join(import.meta.dirname, 'tree-shaking-' + file + '.mjs')
const unwrap = (r) => {
  assert(r.ok, JSON.stringify(r.error))
  return r.value
}
const measure = join(out, 'measure')
const common = read(join(measure, 'A/environment.json'))
const end = read(join(measure, 'history.json'))[0].started + 120 * 60 * 1000

function spawn(file, config, tsx = false) {
  assert(Date.now() < end, '04 cumulative time exhausted')
  execFileSync(
    process.execPath,
    [...(tsx ? ['--import', 'tsx'] : []), script(file), JSON.stringify(config)],
    {
      timeout: end - Date.now(),
      stdio: 'inherit',
    },
  )
}

async function offline(folder, mode, original) {
  const { assemble } = await import('../examples/giraffe-spin/build.mjs')
  await transform('')
  const start = performance.now()
  const { animal, generated, html, metafile, generationMs } = await assemble(8, mode)
  const [[path, output]] = Object.entries(metafile.outputs)
  assert.equal(Object.keys(metafile.outputs).length, 1)
  assert.deepEqual(output.imports, [])
  const shell = readFileSync('examples/giraffe-spin/shell.html', 'utf8').split('/*GAME*/')
  const js = html.slice(shell[0].length, html.length - shell[1].length)
  assert.equal(Buffer.byteLength(js), output.bytes)
  const model = Buffer.from(animal.data, 'base64')
  const data = gunzipSync(model)
  const result = {
    mode,
    path,
    hash: digest(html),
    html: Buffer.byteLength(html),
    js: output.bytes,
    gzip9: gzipSync(js, { level: 9 }).length,
    table: Buffer.byteLength(JSON.stringify(animal.abilities)),
    wind: Buffer.byteLength(generated),
    model: data.length,
    compressed: model.length,
    base64: animal.data.length,
    modelHash: digest(data),
    generationMs,
  }
  save(join(folder, 'metafile.json'), metafile)
  writeFileSync(join(folder, 'index.html'), html)
  result.buildMs = performance.now() - start
  assert.equal(result.hash, original)
  save(join(folder, 'result.json'), result)
}

// Read the pinned probe's original declaration in each installed package.
// This keeps the 48 inactive rules and the event sequence in the same fixture.
function gameInput(dir) {
  const text = readFileSync('docs/features/ir-driven-tree-shaking/probes/game.mjs', 'utf8')
  const start = text.indexOf('const plan = composition.compileGame(')
  assert(start > 0)
  const input =
    text.slice(0, start) +
    'console.log(JSON.stringify({doc:composition.game(request,responder),seen:composition.ref("Origin","seen")}))'
  return JSON.parse(
    execFileSync(process.execPath, ['--input-type=module'], { cwd: dir, input, encoding: 'utf8' }),
  )
}

async function gameBuild({ dir, folder, mode, documents, platform }) {
  const host = join(dir, 'relay-author.mjs')
  writeFileSync(
    host,
    "export * as c from 'everlight-engine/composition'\n" +
      (mode === 'A' ? '' : "export * as bundle from 'everlight-engine/bundle'"),
  )
  const { c, bundle } = await import(pathToFileURL(host).href)
  await transform('')
  const start = performance.now()
  const { doc } = read(documents)
  let plan, contents, result, preparedAt
  if (mode === 'A') {
    const checked = c.compileGame(doc)
    assert.equal(checked.graph.rules.length, 51)
    contents = `import {compileGame} from 'everlight-engine/composition'
let cache
export function link(id) {
  if (id !== 'relay') throw Error(id)
  return cache ??= {ok:true,value:compileGame(${JSON.stringify(doc)})}
}`
    preparedAt = performance.now()
    const built = await build({
      ...common.options,
      platform,
      // Use the same ESM-first resolution as buildDeployment. The UMD
      // distribution of jsonc-parser cannot run standalone in Node ESM.
      ...(platform === 'node' && { mainFields: ['module', 'main'] }),
      absWorkingDir: dir,
      stdin: { contents, resolveDir: dir, sourcefile: 'deployment.mjs' },
      outfile: 'app.mjs',
      tsconfigRaw: {},
    })
    result = { files: built.outputFiles, metafile: built.metafile, bundledAt: performance.now() }
  } else {
    const part = unwrap(bundle.game('relay', doc))
    const target = bundle.target({
      platform,
      mode: mode === 'B' ? 'full' : 'selected',
      events: [{ part: 'relay', name: 'start' }],
      routes: ['ask', 'reply'].map((name) => ({
        emitter: 'relay',
        output: name,
        receiver: 'relay',
        input: name,
        delivery: 'host',
      })),
      observations: ['read', 'subscribe', 'snapshot', 'restore'].map((kind) => ({
        part: 'relay',
        subject: '*',
        kind,
        clock: 'tick',
      })),
    })
    plan = unwrap(bundle.plan(part, target))
    contents = unwrap(bundle.emit(plan)).entries[0].contents
    preparedAt = performance.now()
    result = await buildDeployment({ dir, bundle, plan, contents, platform })
  }
  writeFileSync(join(folder, 'deployment.mjs'), contents)
  return { ...result, plan, bundle, start, preparedAt }
}

async function run(config) {
  const { folder, dir, kind, mode, platform, pair, source, documents, subpath } = config
  if (kind === 'giraffe') return offline(folder, mode, config.original)
  let buildResult
  if (kind === 'game' && !source) buildResult = await gameBuild(config)
  else {
    const entry =
      kind === 'paths' ? pathEntry(pair, mode === 'P0' ? 'root' : mode) : readFileSync(subpath, 'utf8')
    const format = kind === 'paths' ? 'iife' : 'esm'
    await transform('')
    const start = performance.now()
    const built = await build({
      ...common.options,
      platform,
      ...(platform === 'node' && ['game', 'paths'].includes(kind) && { mainFields: ['module', 'main'] }),
      format,
      absWorkingDir: dir,
      logLevel: 'silent',
      outfile: 'app.mjs',
      stdin: {
        contents: entry,
        resolveDir: dir,
        ...(format === 'esm' && { sourcefile: 'deployment.mjs' }),
      },
      ...(source
        ? {
            tsconfig: join(dir, 'tsconfig.json'),
            plugins: [
              {
                name: 'fixed-inputs',
                setup(ctx) {
                  ctx.onResolve({ filter: /^\.\/inputs\.js$/ }, (e) =>
                    basename(e.importer) === 'deployment.mjs'
                      ? { path: join(measure, 'A/inputs.js'), namespace: 'schema' }
                      : undefined,
                  )
                  ctx.onLoad({ filter: /.*/, namespace: 'schema' }, (e) => ({
                    contents: readFileSync(e.path, 'utf8'),
                    resolveDir: dir,
                  }))
                },
              },
            ],
          }
        : { tsconfigRaw: {} }),
    })
    buildResult = { files: built.outputFiles, metafile: built.metafile, start }
  }
  const {
    files: [file],
    metafile,
    start,
    bundle,
    plan,
    evidence,
  } = buildResult
  assert.equal(buildResult.files.length, 1)
  const [chunk] = Object.values(metafile.outputs)
  assert.deepEqual(chunk.imports, [])
  const files = Object.entries(chunk.inputs)
    .filter(([p, r]) => !['<stdin>', 'deployment.mjs'].includes(p) && r.bytesInOutput > 0)
    .map(([p]) => p)
  if (!source)
    assert(
      files.length && files.every((p) => p.startsWith('node_modules/')),
      files.filter((p) => !p.startsWith('node_modules/')).join(),
    )
  else
    assert(
      files.some((p) => p.startsWith('packages/')),
      'Missing local source',
    )
  const measured = {
    kind,
    mode,
    source,
    platform,
    ...entryMetrics(file.contents, evidence),
    assets: [],
    external: [],
    files,
    providers: plan?.providers.length,
  }
  writeFileSync(join(folder, 'app.mjs'), file.contents)
  save(join(folder, 'metafile.json'), metafile)
  save(join(folder, 'build.json'), measured)
  const savedAt = performance.now()
  measured.buildMs = savedAt - start
  if (kind === 'game' && !source) {
    const { preparedAt, bundledAt } = buildResult
    measured.phases = {
      prepare: preparedAt - start,
      bundle: bundledAt - preparedAt,
      save: savedAt - bundledAt,
      verify: 0,
    }
  }
  const { seen } = documents ? read(documents) : {}
  const args = {
    kind,
    platform,
    out: folder,
    seen,
    args: pair?.[4],
    expected: pair?.[5] ?? [
      ['ask', 3],
      ['reply', 7],
      ['seen', 7],
    ],
  }
  let batch = config.batch ?? 1
  if (config.pilot) {
    spawn('samples', { ...args, pilot: true })
    batch = read(join(folder, 'pilot.json')).batch
  }
  spawn('samples', { ...args, batch })
  const { first, resolution, individual, grouped, chrome, count } = read(join(folder, 'sample.json'))
  if (platform === 'browser')
    assert.equal(chrome, read(join(measure, 'A/browser/sine/1A/pilot.json')).chrome)
  if (plan) {
    const start = performance.now()
    const report = unwrap(bundle.verify(plan, { ...evidence, executed: true }))
    save(join(folder, 'verified.json'), report)
    measured.phases.verify = performance.now() - start
    measured.buildMs += measured.phases.verify
    measured.report = report.digest
  }
  save(join(folder, 'result.json'), {
    ...measured,
    batch,
    first,
    resolution,
    chrome,
    count,
    p95: individual.p95,
    zeros: individual.zeros,
    enough: individual.enough,
    batchP95: grouped?.p95,
  })
}

async function series(label, name, base, repeat, priorLock) {
  assert(['paths', 'giraffe', 'game', 'source'].includes(name))
  assert(/^(A|B[1-4])$/.test(label))
  const round = join(measure, label)
  assert(existsSync(join(round, 'summary.json')))
  const environment = read(join(round, 'environment.json'))
  const reference = realpathSync(base)
  const lock = (dir) => digest(readFileSync(join(dir, 'package-lock.json')))
  assert.equal(lock(reference), lock(process.cwd()), 'Source dependency locks differ')
  const roots = [await consumer('baseline'), await consumer('consumer')]
  const locks = roots.map(lock)
  if (priorLock) {
    // A new core tarball may be tested against a frozen relay without
    // replacing the original installation or accepting dependency drift.
    assert(repeat && name === 'game')
    assert.equal(locks[0], environment.locks[0])
    assert.equal(digest(readFileSync(priorLock)), environment.locks[1])
    const original = read(priorLock)
    const candidate = read(join(roots[1], 'package-lock.json'))
    const core = 'node_modules/everlight-engine'
    original.packages[core].integrity = candidate.packages[core].integrity
    assert.deepEqual(candidate, original, 'Only the core tarball may change')
  } else assert.deepEqual(locks, environment.locks, 'Use the installations from this round')
  assert.equal(process.version, environment.node)
  if (repeat !== undefined) assert(name === 'game' && /^[a-zA-Z0-9_-]+$/.test(repeat))
  const folder = join(round, 'controls', repeat ? 'game-' + repeat : name)
  if (repeat) assert(!existsSync(join(folder, 'summary.json')), 'Use a new repeat ID')
  mkdirSync(folder, { recursive: true })
  if (repeat) {
    const file = join(folder, 'environment.json')
    const current = { ...environment, locks }
    if (existsSync(file)) assert.deepEqual(read(file), current)
    else save(file, current)
  }
  const summary = {}
  function trial(key, index, mode, config) {
    const location = join(folder, key, index + mode)
    const result = join(location, 'result.json')
    mkdirSync(location, { recursive: true })
    if (!existsSync(result)) spawn('controls', { ...config, mode, folder: location }, name === 'giraffe')
    const { files, ...info } = read(result)
    const artifact = name === 'giraffe' ? 'index.html' : 'app.mjs'
    assert.equal(info.hash, digest(readFileSync(join(location, artifact))))
    const list = ((summary[key] ??= {})[mode] ??= [])
    if (list.length) {
      assert.equal(info.hash, list[0].hash)
      assert.equal(info.report, list[0].report)
      assert.equal(info.batch, list[0].batch)
    }
    list.push(info)
    return { ...info, files }
  }
  const alternate = [
    ['root', 'leaf'],
    ['leaf', 'root'],
    ['root', 'leaf'],
    ['leaf', 'root'],
    ['root', 'leaf'],
  ]
  if (name === 'giraffe') {
    const original = digest(readFileSync(join(reference, 'examples/giraffe-spin/index.html')))
    for (const [i, order] of alternate.entries())
      for (const variant of order)
        trial('offline', i + 1, variant === 'root' ? 'full' : 'selected', { kind: name, original })
  }
  for (const platform of ['node', 'browser']) {
    if (name === 'paths')
      for (const pair of pairs) {
        const key = platform + '.' + pair[3]
        let batch = 1
        if (platform === 'browser') {
          const first = join(measure, 'A/controls/paths', key, 'pilotP0')
          const result = join(first, 'pilot.json')
          if (!existsSync(result)) {
            assert.equal(label, 'A')
            trial(key, 'pilot', 'P0', { kind: name, dir: roots[0], platform, pair, pilot: true })
            delete summary[key].P0
          }
          batch = read(result).batch
        }
        for (const [i, order] of alternate.entries()) {
          const outputs = {}
          for (const mode of order)
            outputs[mode] = trial(key, i + 1, mode, { kind: name, dir: roots[1], platform, pair, batch })
          checkPath(pair, outputs, read(join(out, 'P0.json')).gait)
        }
      }
    if (name === 'game') {
      const key = platform + '.relay'
      const documents = join(folder, 'game.json')
      const original = gameInput(roots[0])
      assert.deepEqual(original, gameInput(roots[1]))
      save(documents, original)
      let batch = 1
      const pilot = join(measure, 'A/controls/game', key, '1A/pilot.json')
      if (platform === 'browser' && existsSync(pilot)) batch = read(pilot).batch
      for (const [i, order] of common.sequence.entries())
        for (const mode of order) {
          const needsPilot = platform === 'browser' && !existsSync(pilot)
          const data = trial(key, i + 1, mode, {
            kind: name,
            dir: roots[mode === 'A' ? 0 : 1],
            platform,
            documents,
            batch,
            pilot: needsPilot,
          })
          batch = data.batch
        }
    }
    if (name === 'source') {
      for (const pair of pairs)
        for (const mode of ['root', 'leaf']) {
          trial(platform + '.' + pair[3], 1, mode, {
            kind: 'paths',
            dir: process.cwd(),
            source: true,
            platform,
            pair,
          })
        }
      for (const kind of ['sine', 'vector', 'game'])
        for (const mode of 'ABC') {
          const game = kind === 'game'
          const path = game
            ? join(round, 'controls/game', platform + '.relay')
            : join(round, platform, kind)
          const subpath = join(path, '1' + mode, 'deployment.mjs')
          const documents = game ? join(round, 'controls/game/game.json') : undefined
          trial(platform + '.' + kind, 1, mode, {
            kind,
            dir: mode === 'A' ? reference : process.cwd(),
            platform,
            source: true,
            subpath,
            documents,
          })
        }
    }
  }
  save(join(folder, 'summary.json'), summary)
  console.log(label, name, 'OK', Object.keys(summary))
}

if (process.argv[2]?.startsWith('{')) await run(JSON.parse(process.argv[2]))
else if (process.argv.length === 5)
  await series(process.argv[2], process.argv[3], resolve(process.argv[4]))
else if ([7, 9].includes(process.argv.length) && process.argv[5] === '--repeat') {
  if (process.argv.length === 9) assert.equal(process.argv[7], '--reference-lock')
  await series(
    process.argv[2],
    process.argv[3],
    resolve(process.argv[4]),
    process.argv[6],
    process.argv[8],
  )
} else
  throw Error(
    'Usage: tree-shaking-controls.mjs A|B1..B4 game|paths|giraffe|source <P0 source> [--repeat <game ID> [--reference-lock <file>]]',
  )
