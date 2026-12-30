// Build once per family, execute one host at a time. Pair receipts survive interruptions.
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
} from 'node:fs'
import { resolve, join } from 'node:path'
import { createServer } from 'node:http'
import { cpus, availableParallelism, totalmem, release, loadavg } from 'node:os'
import { gzipSync, gunzipSync } from 'node:zlib'
import { chromium } from 'playwright'
import { conditions, order } from './conditions.mjs'
import { inputId } from './identity.mjs'
import { campaigns, planned } from './campaign.mjs'

const [stage, family, platform, ...flags] = process.argv.slice(2)
if (!['A', 'B1', 'B2', 'B3'].includes(stage) || !['web', 'node'].includes(platform))
  throw Error('run.mjs A|B1|B2|B3 meter|world|screen|execution|joint node|web [--pilot] [ids...]')
const matches = flags.filter((x) => !x.startsWith('--'))
const pilot = flags.includes('--pilot')
const verifyBundle = flags.includes('--verify-bundle')
if (
  (pilot && verifyBundle) ||
  flags.some((v) => v.startsWith('--') && !['--pilot', '--verify-bundle'].includes(v))
)
  throw Error('Invalid run option')
const browser = platform === 'web'
const dir = import.meta.dirname,
  root = resolve(dir, '../../../..')
const temp = resolve(root, 'dist/multicore-04'),
  current = join(temp, stage),
  prior = resolve(root, 'dist/multicore-03/baseline')
const out = join(pilot ? temp : dir, pilot ? 'pilots' : 'data', stage, platform)
const bundle = join(current, 'bundle', family + '-' + platform)
const read = (path) => JSON.parse(readFileSync(path))
const sha = (body) => createHash('sha256').update(body).digest('hex')
const cmd = (bin, ...args) => execFileSync(bin, args, { cwd: root, encoding: 'utf8' }).trim()
const power = () =>
  process.platform === 'darwin' ? cmd('pmset', '-g', 'batt').split('\n')[0] : 'unknown'
const stamp = () => ({ at: new Date().toISOString(), load: loadavg(), power: power() })
const sourceId = (base) => {
  const hash = createHash('sha256')
  for (const path of readdirSync(base, { recursive: true })
    .filter((p) => p.endsWith('.js'))
    .sort())
    hash
      .update(path)
      .update('\0')
      .update(readFileSync(join(base, path)))
      .update('\0')
  return hash.digest('hex')
}
const frozen = read(resolve(dir, '../03/baseline.json'))
const tree = inputId(current)
const source = sourceId(join(current, 'core'))
if (sourceId(join(prior, 'core')) !== frozen.build.sha256) throw Error('P0 JS changed')
const pkg = read(join(current, 'package.json'))
function entry(key, old) {
  const sub = '.' + key.slice(key.split('/')[0].length)
  const path = pkg.exports[sub]?.import
  if (!path?.startsWith('./dist/core/')) throw Error('Unmapped engine entry ' + key)
  return resolve(old ? prior : current, 'core', path.slice(12))
}
const workload = family === 'screen' ? 'world' : family
const files = { main: join(dir, workload + '.mjs') }
if (family !== 'meter') files.worker = join(dir, 'worker.mjs')
const allowed = pilot ? undefined : new Set(planned(stage, platform))
if (!pilot && (campaigns[stage].source !== source || campaigns[stage].tree !== tree))
  throw Error('Unregistered build inputs')
const cases = conditions(family, platform).filter(
  (c) => (!allowed || allowed.has(c.id)) && (!matches.length || matches.includes(c.id)),
)
if (!cases.length || (matches.length && cases.length !== matches.length))
  throw Error('Invalid condition list')
mkdirSync(out, { recursive: true })
const lock = join(temp, 'active.lock')
writeFileSync(lock, JSON.stringify({ pid: process.pid, stage, family, platform, pilot }), { flag: 'wx' })
function unlock() {
  if (existsSync(lock) && read(lock).pid === process.pid) rmSync(lock)
}
process.on('exit', unlock)
const key = (profile) => join(out, profile.id + '.json.gz')
const unpack = (name) => JSON.parse(gunzipSync(readFileSync(name)))
function save(path, doc) {
  const next = path + '.next'
  writeFileSync(next, gzipSync(JSON.stringify(doc), { level: 6 }))
  renameSync(next, path)
}
const stampField = () => (process.platform === 'darwin' ? cmd('pmset', '-g', 'therm') : 'unknown')
const options = {
  entryPoints: files,
  outdir: bundle,
  outExtension: { '.js': '.mjs' },
  platform: browser ? 'browser' : 'node',
  bundle: true,
  format: 'esm',
  target: 'es2023',
  metafile: true,
  define: { WEB: String(browser) },
  logLevel: 'silent',
  banner: browser
    ? {}
    : { js: "import { createRequire } from 'node:module';const require=createRequire(import.meta.url)" },
  external: ['node:*'],
  mainFields: browser ? ['browser', 'module', 'main'] : ['module', 'main'],
  nodePaths: [join(root, 'node_modules')],
  absWorkingDir: root,
  tsconfigRaw: { compilerOptions: { useDefineForClassFields: true } },
  plugins: [
    {
      name: 'frozen-builds',
      setup(b) {
        b.onResolve({ filter: /^(baseline|everlight-engine)(\/|$)/ }, ({ path, importer }) => {
          const old =
            path.startsWith('baseline') ||
            importer.startsWith(prior + '/') ||
            importer.includes('/01/execution/terrain.mjs')
          return { path: entry(path, old) }
        })
        b.onResolve({ filter: /^(lab|legacy-lab|engine-internal|rendering)\// }, ({ path }) => {
          const [group, ...suffix] = path.split('/')
          const base = group === 'legacy-lab' ? join(prior, 'source') : current
          const sub =
            group === 'engine-internal'
              ? 'core'
              : group === 'rendering'
                ? 'packages/rendering/src'
                : 'examples/multi-world-runtime/lab'
          return { path: join(base, sub, ...suffix) }
        })
        // P0's direct Execution fixture uses its original field sources.
        b.onResolve({ filter: /packages\/rendering\/src\// }, ({ path, importer }) =>
          importer.includes('/01/execution/terrain.mjs')
            ? {
                path: join(
                  prior,
                  'source',
                  'packages/rendering/src',
                  path.split('packages/rendering/src/')[1],
                ),
              }
            : undefined,
        )
      },
    },
  ],
}
const compiled = await build(options)
const hashes = Object.fromEntries(
  Object.keys(files).map((name) => [name, sha(readFileSync(join(bundle, name + '.mjs')))]),
)
const common = {
  stage,
  family,
  platform,
  pilot,
  head: cmd('git', 'rev-parse', 'HEAD'),
  source,
  tree,
  baseline: frozen.build.sha256,
  hashes,
  conditionSet: sha(readFileSync(join(dir, 'conditions.mjs'))),
  inputs: Object.keys(compiled.metafile.inputs).length,
  node: process.version,
  v8: process.versions.v8,
  os: process.platform,
  release: release(),
  arch: process.arch,
  cpu: cpus()[0].model,
  memory: totalmem(),
  cores: availableParallelism(),
  power: power(),
  thermal: stampField(),
  tsc: frozen.packages.typescript,
  units: 'us',
  isolation: browser,
}
const url = new URL('file://' + bundle + '/main.mjs')
const workerSet = new Set(),
  errors = []
let server, chrome, mod
function checkHost() {
  if (errors.length || workerSet.size) throw Error(JSON.stringify({ errors, workers: workerSet.size }))
  if (power() !== common.power) throw Error('Power changed')
}
async function web() {
  server = createServer((req, res) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    if (req.url === '/') {
      res.setHeader('content-type', 'text/html')
      return res.end(
        '<!doctype html><meta charset=utf-8><title>04</title><link rel="icon" href="data:,"><body>',
      )
    }
    if (['/main.mjs', '/worker.mjs'].includes(req.url)) {
      res.setHeader('content-type', 'text/javascript')
      return res.end(readFileSync(join(bundle, req.url.slice(1))))
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const local = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  chrome = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? (existsSync(local) ? local : undefined),
    chromiumSandbox: true,
  })
  common.chrome = chrome.version()
}
async function condition(original) {
  const cfg = pilot ? { ...original, warm: 2, count: 3 } : original
  const dest = key(cfg)
  const meta = { ...common, started: stamp() }
  let page
  let receipt = { meta, cfg, pairs: [] }
  if (!pilot && existsSync(dest)) {
    receipt = unpack(dest)
    if (
      receipt.meta.source !== source ||
      (stage !== 'A' && receipt.meta.tree !== tree) ||
      receipt.meta.hashes.main !== hashes.main ||
      receipt.meta.hashes.worker !== hashes.worker ||
      JSON.stringify(receipt.cfg) !== JSON.stringify(cfg) ||
      receipt.meta.chrome !== common.chrome ||
      receipt.meta.power !== common.power
    )
      throw Error('Refuse to mix campaign versions for ' + cfg.id)
    if (receipt.error) throw Error('Inspect recorded failure at ' + dest)
    if (receipt.complete) {
      console.log('already measured', cfg.id)
      return
    }
    if (receipt.pending) throw Error('Inspect interrupted pair at ' + dest + ' before resuming')
  }
  const count = pilot ? 1 : 5
  const started = Date.now()
  console.log(new Date().toISOString(), stage, platform, cfg.id, 'open')
  try {
    let execute
    const opts = { ...cfg, build: source, host: common.chrome || common.node, platform, pilot }
    if (browser) {
      page = await chrome.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('worker', (w) => {
        workerSet.add(w)
        w.once('close', () => workerSet.delete(w))
      })
      page.on('console', (m) => {
        if (m.type() === 'error') console.error(m.text())
      })
      await page.goto('http://127.0.0.1:' + server.address().port)
      meta.context = await page.evaluate(async (options) => {
        const m = await import('/main.mjs')
        globalThis.runArm = await m.setup(options)
        let step = Infinity,
          a = performance.now()
        for (let i = 0; i < 8192; i++) {
          const t = performance.now()
          if (t > a) step = Math.min(step, t - a)
          a = t
        }
        return {
          isolated: crossOriginIsolated,
          secure: isSecureContext,
          cores: navigator.hardwareConcurrency,
          resolutionUs: Math.round(step * 1e6) / 1e3,
        }
      }, opts)
      if (!meta.context.isolated || !meta.context.secure) throw Error('Chrome isolation required')
      execute = (side) => page.evaluate((o) => globalThis.runArm(o), side)
    } else {
      meta.context = { resolutionUs: (await import('./common.mjs')).resolution() }
      execute = await mod.setup(opts)
    }
    for (let i = receipt.pairs.length; i < count; i++) {
      const point = stamp()
      receipt.pending = { number: i + 1, order: order[i], point }
      if (!pilot) save(dest, receipt)
      const pair = await execute(order[i])
      if (pair.audit) {
        receipt.audit ??= pair.audit
        delete pair.audit
      }
      if (browser)
        for (let j = 0; workerSet.size && j < 200; j++) await new Promise((r) => setTimeout(r, 5))
      checkHost()
      if (pair.order !== order[i] || pair.A.hash !== pair.B.hash || !pair.A.hash)
        throw Error('pair identity')
      for (const run of [pair.A, pair.B])
        if (run.elapsed.length !== cfg.count || run.elapsed.some((t) => t < 0 || !Number.isFinite(t)))
          throw Error('invalid timing')
      receipt.pairs.push({ number: i + 1, point, ...pair, stopped: stamp(), remaining: workerSet.size })
      delete receipt.pending
      if (i + 1 === count) receipt.complete = true
      save(dest, receipt)
      const p95 = (arm) => arm.elapsed.slice().sort((a, b) => a - b)[Math.ceil(0.95 * cfg.count) - 1]
      console.log(
        cfg.id,
        i + 1,
        order[i],
        p95(pair.A),
        p95(pair.B),
        'us',
        Math.round((Date.now() - started) / 1000) + 's',
      )
    }
  } catch (error) {
    receipt.error = { message: error.message, stack: error.stack, at: stamp() }
    if (!pilot) save(dest, receipt)
    throw error
  } finally {
    await page?.close()
  }
}
try {
  if (verifyBundle) {
    for (const cfg of cases) {
      const report = unpack(key(cfg))
      if (
        !report.complete ||
        report.meta.source !== source ||
        (stage !== 'A' && report.meta.tree !== tree) ||
        JSON.stringify(report.meta.hashes) !== JSON.stringify(hashes)
      )
        throw Error('Cannot reproduce ' + key(cfg))
    }
    console.log(stage, platform, family, cases.length, 'bundles match')
  } else {
    if (browser) await web()
    else mod = await import(url)
    for (const cfg of cases) await condition(cfg)
  }
} finally {
  await chrome?.close()
  server?.closeAllConnections()
  server?.close()
  unlock()
}
