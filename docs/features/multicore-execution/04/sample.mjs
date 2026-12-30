// Unpaired CPU attribution only. No duration from this script can enter an
// acceptance ratio. Use the exact runtime compiled for the preceding campaign.
import { pathToFileURL } from 'node:url'
import { Session } from 'node:inspector/promises'
import { createServer } from 'node:http'
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright'
import { campaigns } from './campaign.mjs'
import { dist, meters, meterProject } from './fixtures.mjs'
import { sha } from './verify.mjs'

const stage = process.argv[2]
const plan = campaigns[stage]
if (!plan || existsSync(join(dist, 'active.lock'))) throw Error('use an idle, recorded build')
const directory = join(import.meta.dirname, 'diagnostics')
mkdirSync(directory, { recursive: true })
const dir = join(dist, stage)
const steps = [
  { host: 'web', kind: 'prior', mode: 'prepare', n: 4, count: 5000 },
  { host: 'web', kind: 'prior', mode: 'sessions', n: 8, count: 1024 },
  {
    host: 'node',
    kind: 'worldProfile',
    n: 100,
    workers: 4,
    warm: 20,
    count: 100,
    id: 'worldProfile-100-4',
  },
  { host: 'node', kind: 'stock', n: 1025, adds: 1, count: 1200 },
  { host: 'node', kind: 'stock', n: 8192, adds: 0, count: 160 },
]
const target = join(directory, stage + '-samples.json.gz')
if (existsSync(target)) throw Error('diagnostic already captured')
function collect(profile, source, file) {
  const origin = []
  let name = ''
  for (const line of source.split('\n')) {
    if (line.startsWith('// '))
      name = line
        .slice(3)
        .replace(/^.*?\/core\//, 'core/')
        .replace(/^.*?node_modules\//, 'node_modules/')
    origin.push(name)
  }
  const self = new Map(),
    total = new Map(),
    parent = new Map(),
    nodes = new Map()
  for (const n of profile.nodes) {
    const { functionName, url, lineNumber } = n.callFrame
    const local = url.endsWith(file)
      ? origin[lineNumber] || 'entry'
      : url.startsWith('node:')
        ? url
        : 'host'
    const key = local + ' ' + (functionName || '<anonymous>')
    nodes.set(n.id, key)
    for (const child of n.children ?? []) parent.set(child, n.id)
  }
  const add = (map, key) => map.set(key, (map.get(key) ?? 0) + 1)
  for (const leaf of profile.samples) {
    const frames = new Set()
    let id = leaf
    add(self, nodes.get(leaf))
    while (id) {
      frames.add(nodes.get(id))
      id = parent.get(id)
    }
    for (const key of frames) add(total, key)
  }
  const sort = (m) => [...m].sort((a, b) => b[1] - a[1])
  return {
    samples: profile.samples.length,
    source: sha(source),
    self: sort(self),
    inclusive: sort(total),
  }
}
async function sample(send, work, source, file) {
  await send('Profiler.enable')
  await send('Profiler.setSamplingInterval', { interval: 100 })
  await send('Profiler.start')
  await work()
  const { profile } = await send('Profiler.stop')
  await send('Profiler.disable')
  return collect(profile, source, file)
}
async function web(cfg) {
  const main = join(dir, 'bundle/execution-web/main.mjs')
  const source = readFileSync(main, 'utf8')
  const service = createServer((req, res) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    const module = req.url === '/main.mjs'
    res.setHeader('Content-Type', module ? 'text/javascript' : 'text/html')
    res.end(module ? source : '<!DOCTYPE html><title>04 diagnostic</title>')
  })
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH ?? (existsSync(chrome) ? chrome : undefined),
      chromiumSandbox: true,
    })
    const page = await browser.newPage()
    const cdp = await page.context().newCDPSession(page)
    await page.goto('http://127.0.0.1:' + service.address().port)
    await page.evaluate(async (cfg) => {
      const m = await import('/main.mjs')
      if (!crossOriginIsolated) throw Error('isolation')
      const batch = await m.openTerrain(cfg, 'B')
      let seq = 0
      globalThis.work = async (count) => {
        for (let i = 0; i < count; i++) {
          const report = await batch.advance(++seq)
          if (report.publication !== seq) throw Error('publication')
        }
      }
      globalThis.finish = () => batch.close()
      await globalThis.work(100)
    }, cfg)
    const data = await sample(
      (name, args) => cdp.send(name, args),
      () => page.evaluate((count) => globalThis.work(count), cfg.count),
      source,
      'main.mjs',
    )
    await page.evaluate(() => globalThis.finish())
    return { ...data, version: browser.version() }
  } finally {
    await browser?.close()
    service.closeAllConnections()
    service.close()
  }
}
// Sample one candidate alone including its opening and final checkpoint.
// No reference arm is measured and no elapsed duration is exported.
async function world(cfg) {
  const file = join(dir, 'bundle/world-node/main.mjs')
  const source = readFileSync(file, 'utf8')
  const { setup } = await import(pathToFileURL(file))
  const execute = await setup({ ...cfg, platform: 'node', host: process.version, build: plan.source })
  const session = new Session()
  session.connect()
  try {
    const data = await sample(
      (name, args) => session.post(name, args),
      async () => {
        const run = await execute('B')
        if (run.B.placement.reason !== 'measured' || run.B.stopped.alive) throw Error('profile scope')
      },
      source,
      'main.mjs',
    )
    return { ...data, version: process.version }
  } finally {
    session.disconnect()
  }
}
async function node(cfg) {
  const m = await meters(stage)
  const source = readFileSync(join(dir, 'diagnostic/meter.mjs'), 'utf8')
  const live = m.compileWorlds(meterProject(m, cfg)).create()
  const h = live.instantiate('line', 'Line')
  live.start(h)
  const scores = cfg.adds ? [] : Array.from({ length: cfg.n }, (_, i) => m.ref('Meter' + i, 'score'))
  const output = new Uint8Array(scores.length)
  const session = new Session()
  session.connect()
  const work = (n) => {
    for (let k = 0; k < n; k++) {
      live.post(h, 'sample', 1)
      live.step(h)
      for (let i = 0; i < scores.length; i++) output[i] = Number(live.read(h, scores[i]) >= 14000)
    }
  }
  try {
    work(50)
    const data = await sample(
      (name, args) => session.post(name, args),
      () => work(cfg.count),
      source,
      'meter.mjs',
    )
    return { ...data, version: process.version }
  } finally {
    session.disconnect()
    live.close()
  }
}
const results = []
for (const cfg of steps) {
  const data =
    cfg.kind === 'worldProfile'
      ? await world(cfg)
      : cfg.host === 'node'
        ? await node(cfg)
        : await web(cfg)
  results.push({ cfg, ...data })
  console.log(cfg.host, cfg.mode ?? cfg.kind, cfg.n, data.samples, data.self.slice(0, 5))
}
writeFileSync(
  target,
  gzipSync(JSON.stringify({ stage, source: plan.source, intervalUs: 100, results })),
  { flag: 'wx' },
)
