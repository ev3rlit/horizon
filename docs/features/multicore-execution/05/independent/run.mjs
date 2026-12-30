import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { arch, cpus, loadavg, platform, release } from 'node:os'
import { join } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { compile, work, here, studies, plan } from './prepare.mjs'

const [host, operation, version = 'C2', key] = process.argv.slice(2)
assert(['node', 'web'].includes(host))
assert(['audit', 'pairs'].includes(operation))
assert(/^[\w-]+$/.test(version))
const audit = operation === 'audit'
const report = process.env.MC05_REPLAY === '1' ? join(work, 'replay') : here
const base = join(report, 'raw', version, host)
const outdir = join(work, version + '-' + host + '-' + operation)
const path = (id) => join(base, id + '.json.gz')
const config = []
function add(prefix, type, options) {
  const [warm, count] = plan.performance[type]
  const family = type === 'worlds' ? 'world' : type === 'broadcast' ? 'meter' : 'execution'
  const id = [prefix, type, options.kind, options.n, options.workers].filter(Boolean).join('-')
  config.push({ id, family, host, warm, count, ...options })
}
if (audit) config.push({ id: 'audit', host, studies })
else {
  if (host === 'web')
    for (const [kind, n, workers] of plan.chrome)
      add('candidate', kind === 'prepare' ? 'prepare' : 'sessions', { kind, n, workers })
  for (const [prefix, { worlds, sessions, prepare, broadcast }] of Object.entries(studies)) {
    for (const kind of ['resident', 'worldAuto'])
      add(prefix, 'worlds', { kind, n: worlds.count, workers: worlds.workers, reason: 'unmeasured' })
    for (const [mode, s] of Object.entries({ sessions, prepare }))
      for (const kind of [mode, 'auto'])
        add(prefix, mode, { kind, n: s.grid, workers: s.slots, mode, owners: s.owners ?? 1 })
    for (const { rows, selected } of broadcast.cases)
      add(prefix, 'broadcast', {
        kind: selected === 'batch' ? 'batch' : 'fallback',
        n: rows,
        adds: broadcast.adds,
        inputs: broadcast.inputs,
      })
  }
}
async function webPair(sequence) {
  const { chromium } = await import('playwright')
  const errors = []
  const server = createServer((req, res) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    if (req.url === '/') {
      res.setHeader('content-type', 'text/html')
      return res.end(
        '<!doctype html><meta charset=utf-8><link rel="icon" href="data:,"><title>Independent 05 checks</title>',
      )
    }
    const match = /^\/([AB])\/(main|pair|worker)\.mjs$/.exec(req.url)
    if (!match) {
      res.writeHead(404)
      return res.end()
    }
    res.setHeader('content-type', 'text/javascript')
    return res.end(readFileSync(join(outdir, match[2] + '.mjs')))
  })
  let browser
  await new Promise((ok, fail) => server.on('error', fail).listen(0, '127.0.0.1', ok))
  try {
    const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH ?? (existsSync(chrome) ? chrome : undefined),
      chromiumSandbox: true,
    })
    const page = await browser.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto('http://127.0.0.1:' + server.address().port)
    const result = await page.evaluate(async (s) => {
      if (!crossOriginIsolated || !isSecureContext) throw Error('isolation')
      const { run } = await import('/A/main.mjs')
      return JSON.stringify(await run(s))
    }, sequence)
    assert.deepEqual(errors, [])
    return { ...JSON.parse(result), chrome: browser.version() }
  } finally {
    await browser?.close()
    server.closeAllConnections()
    server.close()
  }
}
if (!key) {
  const { build } = await compile(host, version, audit)
  mkdirSync(base, { recursive: true })
  const file = join(outdir, 'build.json')
  writeFileSync(file, JSON.stringify(build))
  for (const { id } of config) {
    if (existsSync(path(id))) {
      assert.deepEqual(JSON.parse(gunzipSync(readFileSync(path(id)))).build, build)
      continue
    }
    console.log(new Date().toISOString(), host, id)
    execFileSync(process.execPath, [import.meta.filename, host, operation, version, id], {
      stdio: 'inherit',
    })
  }
} else {
  const build = JSON.parse(readFileSync(join(outdir, 'build.json')))
  const cfg = config.find((c) => c.id === key)
  assert(cfg)
  cfg.build = build.source
  const args = { cfg, orders: plan.orders }
  const stamp = () => ({ at: new Date().toISOString(), load: loadavg() })
  const machine = {
    cpu: cpus()[0].model,
    threads: cpus().length,
    system: [platform(), release(), arch()],
    node: process.version,
  }
  const before = stamp()
  const result =
    host === 'web' ? await webPair(args) : await (await import(join(outdir, 'main.mjs'))).run(args)
  const record = { machine, build, cfg, before, after: stamp(), ...result }
  writeFileSync(path(key), gzipSync(JSON.stringify(record)), { flag: 'wx' })
}
