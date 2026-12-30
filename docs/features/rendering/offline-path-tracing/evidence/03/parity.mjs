// Compare CPU construction in the browser and Node, without opening a graphics device.
import { build } from 'vite'
import { chromium } from 'playwright'
import { withGpuLock, within } from '../../../../../../packages/rendering/tools/gpu-guard.ts'
import { scanFrame } from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import { captureFrame } from '@everlight/rendering/offline'
import { digest } from 'everlight-engine/cinematic/data'
import { isDeepStrictEqual as same } from 'node:util'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
const paths = JSON.parse(readFileSync('tsconfig.json', 'utf8')).compilerOptions.paths

function inspect(scanFrame, captureFrame, digest) {
  const frame = scanFrame(1, { size: [344, 144] })
  const {
    scene: { document, world, camera },
  } = captureFrame(frame)
  const replacer = (_, v) =>
    ArrayBuffer.isView(v) ? digest(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) : v
  return JSON.parse(
    JSON.stringify(
      {
        frame,
        meshes: world.meshes,
        instances: world.instances,
        materials: document.materials,
        fields: document.features,
        camera,
      },
      replacer,
    ),
  )
}
await withGpuLock(async () => {
  const built = await build({
    configFile: false,
    logLevel: 'error',
    plugins: [
      {
        name: 'source-comparison',
        resolveId(id) {
          if (id.endsWith('parity-entry')) return resolve('parity-entry.js')
          if (paths[id]) return resolve(paths[id][0])
        },
        load(id) {
          if (id === resolve('parity-entry.js'))
            return `import {scanFrame} from '${resolve('examples/rendering/spatial-scan/offline.ts')}'
  import {captureFrame} from '@everlight/rendering/offline'
  import {digest} from 'everlight-engine/cinematic/data'
  globalThis.parity=(${inspect})(scanFrame,captureFrame,digest)`
        },
      },
    ],
    build: {
      write: false,
      target: 'esnext',
      lib: { entry: 'parity-entry', formats: ['iife'], name: 'Inspection' },
    },
  })
  const browser = await chromium.launch({
    channel: 'chrome',
    chromiumSandbox: true,
    ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  })
  try {
    await within('source comparison', 90000, async () => {
      const page = await browser.newPage()
      page.on('pageerror', (e) => console.error(e.message))
      await page.addScriptTag({ content: built[0].output[0].code })
      const fromBrowser = await page.evaluate(() => globalThis.parity)
      const fromNode = inspect(scanFrame, captureFrame, digest)
      const differences = {}
      function diff(a, b, path) {
        if (same(a, b)) return
        if (a && b && typeof a === 'object' && typeof b === 'object') {
          for (const key of new Set([...Object.keys(a), ...Object.keys(b)]))
            diff(a[key], b[key], path + '/' + key)
        } else {
          const key = path.split('/')[1]
          const v = (differences[key] ??= { count: 0, max: 0, samples: [] })
          v.count++
          if (typeof a === 'number') v.max = Math.max(v.max, Math.abs(a - b))
          if (v.samples.length < 3)
            v.samples.push({ path, node: String(a).slice(0, 100), browser: String(b).slice(0, 100) })
        }
      }
      diff(fromNode, fromBrowser, '')
      console.log(
        JSON.stringify({ node: process.version, browser: browser.version(), differences }, null, 2),
      )
      if (Object.keys(differences).length) process.exitCode = 1
    })
  } finally {
    await browser.close()
  }
})
