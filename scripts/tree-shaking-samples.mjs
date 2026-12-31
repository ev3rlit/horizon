// Supplementary controls for 04. Every sample loads the exact artifact in a fresh
// JS environment. Only the installed sine/vector protocol sets operation budgets.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'

// Keep this function self-contained. Playwright runs it unchanged in the page.
async function sample({ url, source, kind, args, expected, seen, batch, pilot }) {
  if (source) url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
  const tick = () => performance.now()
  const want = JSON.stringify(expected)
  let count = 0
  const start = tick()
  const api = await import(url)
  const game = kind === 'game' ? api.link('relay').value : undefined
  function check() {
    if (kind === 'game') {
      const log = []
      const a = game.create({ onEmit: (o) => log.push([o.name, o.value]) })
      const b = game.create()
      const [ask] = a.send('start')
      a.send(ask.name, ask.value)
      const replay = []
      const restored = game.restore(JSON.parse(JSON.stringify(a.snapshot())), {
        onEmit: (o) => replay.push([o.name, o.value]),
      })
      a.advanceToTick(999)
      restored.advanceToTick(999)
      if (log.length !== 1 || replay.length || a.read(seen) !== 0) throw Error('Early response')
      a.advanceToTick(1000)
      if (replay.length) throw Error('Shared observer')
      restored.advanceToTick(1000)
      if (replay.length !== 1 || replay[0][0] !== 'reply' || replay[0][1] !== 7)
        throw Error('Lost or duplicated restored output')
      const stop = a.subscribe(seen, (x) => log.push(['seen', x]))
      a.send(...log[1])
      stop()
      restored.send(...replay[0])
      if (
        JSON.stringify(log) !== want ||
        a.read(seen) !== 7 ||
        b.read(seen) !== 0 ||
        JSON.stringify(a.snapshot()) !== JSON.stringify(restored.snapshot())
      )
        throw Error('Relay or restore mismatch')
      for (const s of [a, b, restored]) s.dispose()
    } else if (kind === 'paths') {
      if (JSON.stringify(globalThis.sample(...args)) !== want) throw Error('Path result mismatch')
    } else {
      const t = [0, Math.PI / 2, 3, -1][count % 4]
      const result = api.execute('wave', { inputs: { t } })
      const numeric = kind === 'vector' ? Math.hypot(t, 4) : 2 * Math.sin(t)
      if (!result.ok || !Number.isFinite(result.value) || Math.abs(result.value - numeric) > 1e-12)
        throw Error('Source value mismatch')
    }
    count++
  }
  check()
  const first = tick() - start
  let resolution = Infinity
  for (let i = 0; i < 25; i++) {
    const begin = tick()
    let end
    do end = tick()
    while (begin === end)
    resolution = Math.min(resolution, end - begin)
  }
  function timed(n) {
    const time = tick()
    for (let j = 0; j < n; j++) check()
    return tick() - time
  }
  if (pilot) {
    timed(100)
    let n = 1
    for (; n <= 65536; n *= 2) {
      const median = Array.from({ length: 7 }, () => timed(n)).sort((a, b) => a - b)[3]
      if (median >= resolution * 100) return { batch: n, resolution, median }
    }
    throw Error('Pilot clock resolution')
  }
  function measure(n) {
    for (let i = 0; i < 100; i++) timed(n)
    const raw = Array.from({ length: 1000 }, () => timed(n) / n)
    const p95 = raw.slice().sort((a, b) => a - b)[949]
    const zeros = raw.filter((x) => x === 0).length
    return { n, raw, p95, zeros, enough: !zeros && p95 * n >= 2 * resolution }
  }
  const individual = measure(1)
  const grouped = batch > 1 ? measure(batch) : undefined
  return { first, individual, grouped, resolution, count }
}

async function run(options) {
  const { platform, out } = options
  const file = join(out, 'app.mjs')
  if (platform === 'node') return sample({ ...options, url: pathToFileURL(file).href })
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
    await page.route('**/*', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<!doctype html>',
        headers: {
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
        },
      }),
    )
    await page.goto('http://127.0.0.1/')
    const result = await page.evaluate(sample, { ...options, source: readFileSync(file, 'utf8') })
    return { ...result, chrome: browser.version() }
  } finally {
    await browser.close()
  }
}

const config = JSON.parse(process.argv[2])
writeFileSync(
  join(config.out, config.pilot ? 'pilot.json' : 'sample.json'),
  JSON.stringify(await run(config)) + '\n',
)
