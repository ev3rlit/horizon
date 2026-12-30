import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { cpus, loadavg, platform, arch, release } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { compile, work, fileId } from './build.mjs'

const [operation, host, key] = process.argv.slice(2)
const root = resolve(import.meta.dirname, '../../../..')
const target = resolve(process.env.POLICY_OUT ?? join(work, 'replay'))
const plan = [
  ['E2', 'S', 'D', 1, 120],
  ['E3', 'F2', 'D', 16, 16],
  ['E4', 'D', 'T', 36, 20],
  ['E5', 'R', 'B', 1, 120],
  ['E6', 'F2', 'D', 1, 100],
]
const hosts = ['node', 'web']
const write = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
const stamp = () => ({ at: new Date().toISOString(), load: loadavg() })
const bundle = join(work, host ?? 'node')
const read = (path) => JSON.parse(readFileSync(path))
const site = async (cfg) => {
  const { chromium } = await import('playwright')
  const server = createServer((req, res) => {
    if (cfg.isolate) {
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
      res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    }
    res.setHeader('Cache-Control', 'no-store')
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html')
      return res.end(
        '<!doctype html><meta charset="utf-8"><link rel=icon href=data:,><title>Execution Policy E1–E6</title>',
      )
    }
    if (!['/main.mjs', '/worker.mjs'].includes(req.url)) return res.writeHead(404).end()
    res.setHeader('Content-Type', 'text/javascript')
    res.end(readFileSync(join(bundle, req.url.slice(1))))
  })
  let browser
  await new Promise((ok, bad) => server.once('error', bad).listen(0, '127.0.0.1', ok))
  try {
    const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    browser = await chromium.launch({
      chromiumSandbox: true,
      executablePath: process.env.CHROMIUM_PATH ?? (existsSync(chrome) ? chrome : undefined),
    })
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto('http://127.0.0.1:' + server.address().port)
    await page.bringToFront()
    const result = await page.evaluate(async (cfg) => {
      if (!isSecureContext || crossOriginIsolated !== !!cfg.isolate || document.hidden)
        throw Error('bad web environment')
      const harness = await import('/main.mjs')
      const data = await (cfg.audit ? harness.audit() : harness.run(cfg))
      return JSON.stringify({ ...data, isolated: crossOriginIsolated, visible: !document.hidden })
    }, cfg)
    assert.deepEqual(errors, [])
    return { ...JSON.parse(result), chrome: browser.version() }
  } finally {
    await browser?.close()
    server.closeAllConnections()
    server.close()
  }
}
function launch(operation, host, key) {
  execFileSync(process.execPath, [import.meta.filename, operation, host, key], { stdio: 'inherit' })
}
if (operation === 'build') {
  for (const host of hosts) console.log(host, (await compile(host)).source)
} else if (operation === 'audit' || operation === 'one') {
  assert(hosts.includes(host))
  const dir = join(target, host)
  mkdirSync(dir, { recursive: true })
  const audit = operation === 'audit'
  const cfg = audit
    ? { audit: true, isolate: key === 'isolated' }
    : read(join(target, 'manifest.json')).jobs.find(
        (x) => x.host === host && x.id + '-' + x.side === key,
      )
  assert(cfg)
  const { source, main, worker } = read(join(bundle, 'build.json'))
  const hashes = { source, main, worker }
  for (const name of ['main', 'worker']) assert.equal(fileId(join(bundle, name + '.mjs')), hashes[name])
  if (!audit) assert.deepEqual(hashes, read(join(target, 'manifest.json')).build[host])
  const before = stamp()
  const result =
    host === 'web'
      ? await site(cfg)
      : await (await import(join(bundle, 'main.mjs')))[audit ? 'audit' : 'run'](cfg)
  const body = { ...result, hashes, beforeRun: before, afterRun: stamp() }
  const dest = join(
    dir,
    audit ? 'audit' + (key === 'isolated' ? '-isolated' : '') + '.json' : key + '.json.gz',
  )
  if (audit) write(dest, body)
  else writeFileSync(dest, gzipSync(JSON.stringify(body)), { flag: 'wx' })
  console.log(
    host,
    key ?? operation,
    result.logical,
    result.final,
    result.sessions?.map((s) => s.decisions.map((d) => d.width).join('+')).join(' '),
  )
} else if (operation === 'pairs') {
  const manifest = join(target, 'manifest.json')
  const build = {},
    jobs = []
  for (const host of hosts) {
    const { source, main, worker, files } = read(join(work, host, 'build.json'))
    build[host] = { source, main, worker }
    for (const [name, hash] of Object.entries(files)) assert.equal(fileId(join(root, name)), hash, name)
    const audit = read(join(target, host, 'audit.json'))
    assert.deepEqual(audit.hashes, build[host])
    if (host === 'web')
      assert.deepEqual(read(join(target, host, 'audit-isolated.json')).hashes, build[host])
    const inputs = join(target, host, 'inputs.json.gz')
    if (!existsSync(inputs)) writeFileSync(inputs, gzipSync(JSON.stringify(files)), { flag: 'wx' })
    assert.deepEqual(read(join(work, host, 'build.json')).files, files)
    for (const [i, [id, a, b, opens, count]] of plan.entries()) {
      const order = (i + Number(host === 'web')) % 2 ? 'BA' : 'AB'
      for (const side of order)
        jobs.push({ host, id, side, policy: side === 'A' ? a : b, opens, count, order })
    }
  }
  if (!existsSync(manifest))
    write(manifest, {
      created: stamp(),
      commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
      node: process.version,
      system: [platform(), arch(), release()],
      cpu: cpus()[0].model,
      threads: cpus().length,
      limits: { pairs: 10 },
      build,
      jobs,
    })
  const prior = read(manifest)
  assert.deepEqual(prior.build, build)
  assert.deepEqual(prior.jobs, jobs)
  for (const job of jobs) {
    const label = job.id + '-' + job.side
    if (!existsSync(join(target, job.host, label + '.json.gz'))) launch('one', job.host, label)
  }
} else throw Error('build | audit node | audit web [isolated] | pairs')
