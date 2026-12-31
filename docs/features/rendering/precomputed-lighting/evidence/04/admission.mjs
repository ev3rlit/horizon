// Observe unchanged isolated-chamber work. None of these frames enter the product timing matrix.
import { build } from 'vite'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { browserJob } from './browser.mjs'
import assert from 'node:assert/strict'
const [root, file] = process.argv.slice(2)
const outDir = resolve(root)
const entry = fileURLToPath(new URL('chamber.mjs', import.meta.url))
const {
  compilerOptions: { paths },
} = JSON.parse(readFileSync('tsconfig.json'))
const journal = { api: 'webgl2', size: [1920, 1080], errors: [] }
await build({
  plugins: [
    {
      name: 'measure-admission',
      enforce: 'pre',
      resolveId(id, from) {
        if (from === entry && paths[id]) return resolve(paths[id][0])
      },
      transform(src, id) {
        if (id !== entry) return
        const mark = "requireValue(sample,'Missing lighting state')"
        assert.equal(src.split(mark).length, 2)
        return src.replace(
          mark,
          mark +
            `
        const logEntry={i,delay:sample.delayMs,p95:sample.mainP95,step:sample.step,gpu:report.timing?.gpu,frame:report.timing?.frame,main:sample.mainGpuMs}
        if(i===1||i===84)logEntry.passes=report.passes.filter(p=>p.state==='ran').map(p=>p.pass)
        ;(window.framesObserved??=[]).push(logEntry)
      `,
        )
      },
    },
  ],
  configFile: resolve('examples/rendering/spatial-scan/vite.config.ts'),
  build: {
    outDir,
    emptyOutDir: false,
    rollupOptions: { input: entry, output: { entryFileNames: 'replay.js' } },
  },
})
writeFileSync(
  join(outDir, 'index.html'),
  '<!doctype html><meta charset=utf-8><link rel="icon" href="data:,"><script type=module src="./replay.js"></script>',
  { flag: 'wx' },
)
await browserJob(root, file, journal, async (page, url) => {
  await page.goto(url)
  journal.log = await page.evaluate(async () => {
    try {
      await window.chamber('webgl2', 'moments', false)
    } catch (err) {
      if (!String(err).includes('Cell did not publish')) throw err
    }
    return window.framesObserved
  })
})
assert(journal.log.length)
writeFileSync(file, JSON.stringify(journal) + '\n', { flag: 'wx' })
for (const kind of ['delay', 'gpu', 'p95', 'main']) {
  const a = journal.log
    .slice(4)
    .map((r) => r[kind])
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
  console.log(
    kind,
    a.length,
    [0, 0.05, 0.25, 0.5, 0.75, 0.95, 1].map((x) => a[Math.round((a.length - 1) * x)]?.toFixed(2)),
  )
}
