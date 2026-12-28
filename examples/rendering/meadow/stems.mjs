import { build, loadConfigFromFile } from 'vite'
import { execFileSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { startBrowser, output } from './test-browser.mjs'

const root = resolve('examples/rendering/meadow')
async function bundle(original) {
  const config = await loadConfigFromFile(
    { command: 'build', mode: 'production' },
    resolve(root, '../demos/vite.config.ts'),
  )
  const built = await build({
    configFile: false,
    resolve: config.config.resolve,
    logLevel: 'error',
    plugins: original
      ? [
          {
            name: 'original-grid',
            enforce: 'pre',
            load(id) {
              const relative = id.startsWith(root + '/') ? id.slice(root.length + 1) : ''
              if (
                ['growth.ts', 'planting.ts', 'air.ts', 'mulch.ts', 'forbs.ts', 'lamina.ts'].includes(
                  relative,
                )
              )
                return execFileSync('git', ['show', '9c843a1b:examples/rendering/meadow/' + relative], {
                  encoding: 'utf8',
                })
            },
          },
        ]
      : [],
    build: {
      write: false,
      target: 'es2023',
      lib: { entry: resolve(root, 'stems.probe.ts'), formats: ['es'] },
      rollupOptions: { output: { codeSplitting: false } },
    },
  })
  return (Array.isArray(built) ? built[0] : built).output.find((x) => x.type === 'chunk' && x.isEntry)
    .code
}

// Float attachment words, XOR against the previous position of the same
// endpoint, then gzip. This is reversible, including sub-micrometre drift.
function pack(raw) {
  const words = raw.shots.flatMap((s) => raw.vertices.flatMap(([name]) => s.samples[name]))
  assert.ok(words.every((x) => Number.isFinite(x) && Math.fround(x) === x))
  const bytes = Buffer.alloc(words.length * 4)
  const row = raw.vertices.length * 512 * 3
  for (let i = 0; i < words.length; i++) bytes.writeFloatLE(words[i], i * 4)
  for (let i = words.length - 1; i >= row; i--) {
    const delta = bytes.readUInt32LE(i * 4) ^ bytes.readUInt32LE((i - row) * 4)
    bytes.writeUInt32LE(delta >>> 0, i * 4)
  }
  return gzipSync(bytes, { level: 9 })
}

function assess(rows) {
  const key = (name, i, n = 0) => rows[n].samples[name].slice(i * 3, i * 3 + 3)
  const error = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]))
  const peaks = {}
  for (const name of Object.keys(rows[0].samples)) {
    let root = 0,
      tip = 0,
      lost = 0
    for (let i = 0; i < 256; i++) {
      const first = key(name, i),
        last = key(name, i + 256)
      assert.ok(last[1] > first[1])
      let short = false
      for (let k = 1; k < rows.length; k++) {
        const a = key(name, i, k),
          b = key(name, i + 256, k)
        root = Math.max(root, error(first, a))
        tip = Math.max(tip, error(last, b))
        if (b[1] - a[1] < (last[1] - first[1]) * 0.9) short = true
      }
      lost += Number(short)
    }
    peaks[name] = { root, tip, lost }
  }
  let seam = 0
  for (let k = 0; k < 4; k++)
    for (let i = 0; i < 512; i++) seam = Math.max(seam, error(key('detail', i, k), key('blades', i, k)))
  return { seam, peaks }
}
const [onlyApi, onlyHeight, onlyMode] = process.argv.slice(2)
const browser = await startBrowser()
try {
  for (const version of onlyMode ? [onlyMode] : ['03', '04']) {
    const program = await bundle(version === '03')
    for (const api of onlyApi ? [onlyApi] : ['webgpu', 'webgl2'])
      for (const height of onlyHeight ? [Number(onlyHeight)] : [1080, 2160]) {
        const page = await browser.newPage()
        const faults = []
        page.on('pageerror', (e) => faults.push(e.message))
        page.on('console', (m) => {
          if (m.type() === 'error') faults.push(m.text().slice(0, 350))
        })
        await page.route('**/*', (r) =>
          r.fulfill(
            r.request().url() === 'http://localhost/probe.mjs'
              ? { contentType: 'text/javascript', body: program }
              : { contentType: 'text/html', body: '<!doctype html><title>Stem coordinates</title>' },
          ),
        )
        await page.goto('http://localhost/')
        const renderer = await page.evaluate(async (api) => {
          if (api === 'webgpu') {
            const a = await navigator.gpu.requestAdapter()
            const { vendor, architecture, isFallbackAdapter } = a.info
            return { vendor, architecture, isFallbackAdapter }
          }
          const gl = document.createElement('canvas').getContext('webgl2')
          const ext = gl.getExtension('WEBGL_debug_renderer_info')
          return gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)
        }, api)
        assert.ok(!renderer.isFallbackAdapter && !/swiftshader|llvmpipe/i.test(JSON.stringify(renderer)))
        const raw = await page.evaluate(
          async ([api, height]) => (await import('/probe.mjs')).traceStems(api, height),
          [api, height],
        )
        assert.deepEqual(faults, [])
        assert.deepEqual(raw.renderSize, [(height * 16) / 9, height])
        const runs = [0.35, 1.63].map((altitude) => ({
          altitude,
          ...assess(raw.shots.filter((s) => s.altitude === altitude)),
        }))
        const bytes = pack(raw)
        const name = ['stems', version, api, height].join('-')
        const report = {
          version,
          api,
          height,
          renderer,
          chrome: browser.version(),
          vertices: raw.vertices,
          poses: raw.shots.map(({ distance, altitude }) => [altitude, distance]),
          runs,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        }
        console.log(name, JSON.stringify(runs))
        writeFileSync(join(output, name + '.f32.gz'), bytes)
        writeFileSync(join(output, name + '.json'), JSON.stringify(report, null, 2) + '\n')
        if (version === '04')
          for (const r of runs) {
            assert.ok(r.seam < 0.00001)
            for (const v of Object.values(r.peaks))
              assert.ok(v.root < 0.00001 && v.tip < 0.00001 && v.lost === 0)
          }
        await page.close()
      }
  }
} finally {
  await browser.close()
}
