// Run from anywhere with Node 24. Only the requested measurements are written.
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, renameSync } from 'node:fs'
import { arch, cpus, availableParallelism, release, tmpdir, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { createServer } from 'node:http'
import { chromium } from 'playwright'

const dir = import.meta.dirname
const root = resolve(dir, '../../../..')
const out = resolve(process.env.OUT ?? join(root, 'artifacts/multicore-execution/01'))
const [group, platform, flag] = process.argv.slice(2)
if (
  !['world', 'screen', 'compute', 'audit', 'replay', 'mixed', 'execution'].includes(group) ||
  !['node', 'web', 'plain'].includes(platform) ||
  (group === 'screen' && platform !== 'web') ||
  (group === 'replay' && platform !== 'node') ||
  (flag && flag !== '--smoke')
)
  throw Error('run.mjs world|screen|compute|audit|replay|mixed|execution node|web|plain [--smoke]')
const browser = platform !== 'node'
const isolated = platform === 'web'
const smoke = flag === '--smoke'
const id = [group, platform, ...(smoke ? ['smoke'] : [])].join('-')
const tmp = mkdtempSync(join(tmpdir(), 'everlight-multicore-'))
const pkg = JSON.parse(readFileSync(join(root, 'package.json')))
function command(binary, args) {
  const r = spawnSync(binary, args, { cwd: root, encoding: 'utf8' })
  if (r.status !== 0) throw Error(r.error?.message ?? r.stdout + r.stderr)
  return r.stdout.trim()
}
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const options = { group, platform, smoke, pairs: smoke ? 1 : 5 }
const meta = {
  ...options,
  created: new Date().toISOString(),
  head: command('git', ['rev-parse', 'HEAD']),
  cpu: cpus()[0].model,
  available: availableParallelism(),
  arch: arch(),
  os: process.platform,
  release: release(),
  memory: totalmem(),
  node: process.version,
  v8: process.versions.v8,
  tsc: command('node_modules/.bin/tsc', ['-v']),
}
const groups = []
const publish = (result) => {
  groups.push(result)
  console.log(
    id,
    groups.length,
    result.test,
    result.variant ?? '',
    result.n ?? '',
    result.count ?? '',
    (result.ratio ?? 0).toFixed(3),
  )
}
async function web() {
  const server = createServer((req, res) => {
    if (isolated) {
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
      res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    }
    if (req.url === '/') {
      res.setHeader('content-type', 'text/html')
      res.end(
        '<!doctype html><meta charset=utf-8><link rel="icon" href="data:,"><title>Everlight Core</title><script type=module src=/main.mjs></script>',
      )
    } else if (['/main.mjs', '/worker.mjs'].includes(req.url)) {
      res.setHeader('content-type', 'text/javascript')
      res.end(readFileSync(join(tmp, req.url.slice(1))))
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  let b
  try {
    b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, chromiumSandbox: true })
    meta.chromium = b.version()
    const page = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
    const errors = []
    const workers = new Set()
    page.on('worker', (w) => {
      workers.add(w)
      w.once('close', () => workers.delete(w))
    })
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    page.on('console', (m) => {
      if (m.type() === 'error') console.error(m.text())
    })
    await page.exposeFunction('recordResult', publish)
    await page.goto('http://127.0.0.1:' + server.address().port)
    await page.waitForFunction(() => typeof globalThis.study === 'function')
    meta.context = await page.evaluate(() => ({
      isolated: crossOriginIsolated,
      sab: typeof SharedArrayBuffer === 'function',
      secure: isSecureContext,
      cores: navigator.hardwareConcurrency,
    }))
    if (meta.context.isolated !== isolated) throw Error('isolation mismatch')
    await page.evaluate((opts) => globalThis.study(opts, globalThis.recordResult), options)
    for (let n = 0; workers.size && n < 100; n++) await new Promise((r) => setTimeout(r, 10))
    if (errors.length || workers.size) throw Error(JSON.stringify({ errors, workers: workers.size }))
    meta.remaining = workers.size
  } finally {
    await b?.close()
    server.close()
  }
}
try {
  const start = Date.now()
  command('node_modules/.bin/tsc', ['-p', 'tsconfig.core.json', '--outDir', join(tmp, 'dist/core')])
  meta.simulation = sha(readFileSync(join(tmp, 'dist/core/composition/simulation.js')))
  const source = group === 'screen' || group === 'world' ? 'world' : group
  const entries = { main: join(dir, source + '.mjs') }
  if (source === 'execution') {
    entries.main = join(dir, 'execution/study.mjs')
    entries.worker = join(dir, 'execution/worker.mjs')
    meta.execution = Object.fromEntries(
      ['lane', 'session', 'link', 'plan'].map((name) => [
        name,
        sha(readFileSync(join(tmp, 'dist/core/execution', name + '.js'))),
      ]),
    )
    if (process.platform === 'darwin') meta.power = command('pmset', ['-g', 'batt']).split('\n')[0]
  }
  if (source === 'mixed') entries.worker = join(dir, 'compute-worker.mjs')
  if (source === 'replay') entries['node-worker'] = join(tmp, 'dist/core/trials/node-worker.js')
  if (['compute', 'world'].includes(source)) entries.worker = join(dir, source + '-worker.mjs')
  const output = await build({
    entryPoints: entries,
    outdir: tmp,
    outExtension: { '.js': '.mjs' },
    platform: browser ? 'browser' : 'node',
    bundle: true,
    metafile: true,
    format: 'esm',
    target: 'es2023',
    define: { WEB: String(browser), SCREEN: String(group === 'screen') },
    banner: browser
      ? {}
      : {
          js: "import { createRequire } from 'node:module'; const require=createRequire(import.meta.url)",
        },
    external: ['node:*'],
    mainFields: browser ? ['browser', 'module', 'main'] : ['module', 'main'],
    nodePaths: [join(root, 'node_modules')],
    absWorkingDir: root,
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: true } },
    plugins: [
      {
        name: 'isolated-engine',
        setup(b) {
          b.onResolve({ filter: /^everlight-engine(\/|$)/ }, ({ path }) => {
            const key = '.' + path.slice('everlight-engine'.length)
            return { path: resolve(tmp, pkg.exports[key].import) }
          })
        },
      },
    ],
  })
  meta.bundles = Object.fromEntries(
    Object.keys(entries).map((name) => [name, sha(readFileSync(join(tmp, name + '.mjs')))]),
  )
  meta.inputs = Object.keys(output.metafile.inputs).length
  if (source === 'replay') {
    writeFileSync(join(tmp, 'package.json'), JSON.stringify({ type: 'module' }))
    renameSync(join(tmp, 'node-worker.mjs'), join(tmp, 'node-worker.js'))
  }
  if (browser) await web()
  else {
    const { study } = await import(new URL('file://' + tmp + '/main.mjs'))
    await study(options, publish)
    meta.rssMiB = process.resourceUsage().maxRSS / 1024
  }
  meta.elapsedMs = Date.now() - start
  mkdirSync(out, { recursive: true })
  const dest = join(out, id + '.json.gz')
  writeFileSync(dest + '.part', gzipSync(JSON.stringify({ meta, groups }), { level: 9 }))
  renameSync(dest + '.part', dest)
  console.log('saved', dest, meta.elapsedMs, 'ms')
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
