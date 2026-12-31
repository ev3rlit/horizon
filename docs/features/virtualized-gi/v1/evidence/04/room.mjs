import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { resolveSources, fingerprint } from './build.mjs'
import { browserJob } from './device.mjs'
const [label, apis = 'webgpu,webgl2', modes = 'basis,moments,distance', prefix = label] =
  process.argv.slice(2)
const root = resolve('artifacts/virtualized-gi/04', label, 'room')
const dest = join(import.meta.dirname, 'room', prefix)
mkdirSync(dest, { recursive: true })
if (!existsSync(join(root, 'index.html'))) {
  await build({
    configFile: resolve('examples/rendering/spatial-scan/vite.config.ts'),
    resolve: resolveSources,
    logLevel: 'error',
    build: {
      emptyOutDir: false,
      outDir: root,
      rollupOptions: {
        input: join(import.meta.dirname, 'room-browser.mjs'),
        output: { entryFileNames: 'probe.js' },
      },
    },
  })
  writeFileSync(
    join(root, 'index.html'),
    '<html><head><link rel="icon" href="data:,"></head><body style="margin:0;overflow:hidden"><script type="module" src="./probe.js"></script></body></html>',
    { flag: 'wx' },
  )
}
const bundle = fingerprint(root)
if (apis === 'build') console.log(bundle)
else
  for (const api of apis.split(','))
    for (const mode of modes.split(',')) {
      const r = { api, mode, bundle, at: new Date().toISOString(), size: [1920, 1080], errors: [] }
      const file = join(dest, api + '-' + mode + '.json')
      if (existsSync(file)) continue
      try {
        await browserJob(root, file, r, async (page, url) => {
          await page.goto(url)
          r.data = await page.evaluate(
            async ([api, mode]) => {
              try {
                return await (mode === 'basis' ? window.basis(api) : window.room(api, mode))
              } catch (e) {
                return { error: e.message, stack: e.stack?.slice(0, 800), journal: window.roomLog }
              }
            },
            [api, mode],
          )
          if (r.data.error) throw Error(r.data.error)
          assert.deepEqual(r.data.size, r.size)
          if (mode === 'basis') {
            const [uniform, ...axes] = r.data.results
            r.verdict = {
              constant: uniform.max <= 0.02,
              axes: axes.length === 6 && axes.every((a) => a.max <= 0.02),
            }
          } else {
            const verdict = (x) => (x == null ? 'unknown' : x <= 0.05)
            r.verdict = { wall: verdict(r.data.ratio), back: verdict(r.data.backRatio) }
          }
        })
      } catch (e) {
        r.errors.push(String(e).slice(0, 900))
        process.exitCode = 1
      }
      r.end = new Date().toISOString()
      writeFileSync(file, JSON.stringify(r, null, 2) + '\n', { flag: 'wx' })
      console.log(label, api, mode, r.verdict, r.data?.ratio, r.data?.backRatio, r.errors)
    }
