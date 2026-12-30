// One fresh process or page per pair. Neither an individual time nor host load controls inclusion.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { arch, cpus, loadavg, platform, release } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'
import { here, work, hash, read } from './prepare.mjs'

const [stage, id, index] = process.argv.slice(2)
const count = { control: 4, pilot: 2, node: 46, web: 8 }[stage]
assert(count && (stage === 'control' ? id === 'B3' : /^C[123]$/.test(id)))
const host = stage === 'web' ? 'web' : 'node'
const A = read(join(work, 'B3.json')),
  B = read(join(work, id + '.json'))
const dir = join(work, stage === 'pilot' ? stage + id : stage)
const order = Array.from({ length: count }, (_, i) => ['AB', 'BA', 'BA', 'AB'][i % 4])
const meta = {
  stage,
  host,
  order,
  A,
  B,
  node: process.version,
  cpu: cpus()[0].model,
  threads: cpus().length,
  platform: platform(),
  release: release(),
  arch: arch(),
}
const source = (key, file) => join(work, key + '-' + host, file + '.mjs')
const path = (i) => join(dir, 'pair-' + i + '.json.gz')
const file = join(dir, 'run.json')
const old = JSON.parse(gunzipSync(readFileSync(join(here, '../observed/data-node/pair-61.json.gz'))))
  .pair.B
function stamp() {
  return { timestamp: Date.now(), load: loadavg(), cpu: process.cpuUsage() }
}
async function nodePair(sequence) {
  const { compare } = await import(pathToFileURL(source(A.id, 'pair')))
  const a = await import(pathToFileURL(source(A.id, 'main')).href + '?A')
  const b = await import(pathToFileURL(source(B.id, 'main')).href + '?B')
  return compare(sequence, a, b)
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
        '<!doctype html><meta charset=utf-8><link rel="icon" href="data:,"><title>World checkpoint comparison</title>',
      )
    }
    const match = /^\/([AB])\/(main|pair|worker)\.mjs$/.exec(req.url)
    if (!match) {
      res.writeHead(404)
      return res.end()
    }
    res.setHeader('content-type', 'text/javascript')
    return res.end(readFileSync(source(match[1] === 'A' ? A.id : B.id, match[2])))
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
      const { compare } = await import('/A/pair.mjs')
      return compare(s, await import('/A/main.mjs'), await import('/B/main.mjs'))
    }, sequence)
    assert.deepEqual(errors, [])
    return { ...result, chrome: browser.version() }
  } finally {
    await browser?.close()
    server.closeAllConnections()
    server.close()
  }
}
const manifest = { ...meta, collector: hash(import.meta.filename) }
if (!index) {
  mkdirSync(dir, { recursive: true })
  if (!existsSync(file)) writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  assert.deepEqual(read(file), manifest)
  for (let i = 1; i <= count; i++)
    if (!existsSync(path(i)))
      execFileSync(process.execPath, ['--expose-gc', import.meta.filename, stage, id, String(i)], {
        stdio: 'inherit',
      })
} else {
  const i = Number(index)
  assert(order[i - 1] && !existsSync(path(i)))
  assert.deepEqual(read(file), manifest)
  for (const build of [A, B])
    for (const [k, h] of Object.entries(build[host])) assert.equal(hash(source(build.id, k)), h)
  const before = stamp()
  const pair = await (host === 'web' ? webPair : nodePair)(order[i - 1])
  const after = stamp()
  writeFileSync(path(i), gzipSync(JSON.stringify({ i, run: hash(file), before, pair, after })), {
    flag: 'wx',
  })
  for (const label of ['A', 'B']) {
    assert.equal(pair[label].hash, old.hash)
    assert.deepEqual(pair[label].ticks, old.ticks)
    assert.deepEqual(pair[label].commits, old.commits)
    assert.equal(pair[label].bytes, old.bytes)
  }
  const brief = ({ timing, save, resume }) =>
    [
      timing[20].elapsed,
      timing[84].elapsed,
      timing.reduce((s, r) => s + r.elapsed, 0),
      save.elapsed,
      resume.elapsed,
    ]
      .map((n) => (n / 1e3).toFixed(1))
      .join(' ')
  console.log(stage, i, pair.order, brief(pair.A), '/', brief(pair.B))
}
