/** Open the real two-window viewer in a clean page alongside another live
 * WebGL panel. Keep some retired DOM nodes alive deliberately. The control
 * lends a single live canvas to the scene, then uses it again after disposal. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { withGpuPage } from '../gpu-page'
import { within } from '../gpu-guard'
import { sha } from '../radiance-continuous-ledger'
import { waitForSlot } from './slot'
import { observePressure, pressure } from './context-limit'

const trial = Number(process.argv[2])
const policy = process.argv[3]
assert([1, 2, 3].includes(trial) && ['discard', 'pinned', 'borrowed'].includes(policy))
type Bridge = typeof globalThis & {
  start: (root: HTMLElement) => Promise<() => void>
  scene: (
    canvas: HTMLCanvasElement,
    api: 'webgl2',
    input: { left: number; right: number; blocked: boolean },
  ) => Promise<{ draw: () => Promise<{ gpu: number[] }>; dispose: () => void }>
}
const entry = {
  resolveDir: process.cwd(),
  contents: `import { openBand } from './examples/rendering/radiance-band/viewer'
 import { openScene } from './examples/rendering/radiance-band/scene'
 globalThis.start=openBand
 globalThis.scene=openScene`,
}
let build = ''
await waitForSlot()
const data = await withGpuPage(
  entry,
  (page, { browser }) =>
    within('independent canvas owners', 120000, async () => {
      const warnings = observePressure(page)
      const result = await page.evaluate(async (policy) => {
        history.replaceState(null, '', '?api=webgl2')
        const app = globalThis as Bridge,
          root = document.createElement('main'),
          other = document.createElement('canvas')
        const canvas = document.createElement('canvas')
        canvas.width = 1920
        canvas.height = 1080
        document.body.replaceChildren(other, root)
        if (policy === 'borrowed') root.append(canvas)
        const neighbor = other.getContext('webgl2', { preserveDrawingBuffer: true })!
        neighbor.clearColor(0, 1, 0, 1)
        neighbor.clear(neighbor.COLOR_BUFFER_BIT)
        const pixel = new Uint8Array(4)
        neighbor.readPixels(0, 0, 1, 1, neighbor.RGBA, neighbor.UNSIGNED_BYTE, pixel)
        const first = Array.from(pixel),
          rows = [],
          retired: HTMLCanvasElement[] = []
        for (let i = 0; i < 40; i++) {
          const before = performance.now()
          let owner: HTMLCanvasElement, values: number[], close: () => void
          if (policy === 'borrowed') {
            const scene = await app.scene(canvas, 'webgl2', { left: 10, right: 0, blocked: false })
            owner = canvas
            close = scene.dispose
            values = (await scene.draw()).gpu
          } else {
            close = await app.start(root)
            owner = root.querySelector('canvas')!
            values = Array.from(root.querySelectorAll('output'), (n) => Number(n.value))
            if (root.querySelector('.band-lab')?.getAttribute('data-revision') !== '1')
              throw Error('Missing first revision')
          }
          const context = owner.getContext('webgl2')!
          const opened = performance.now()
          const live = context.isContextLost()
          close()
          const closed = performance.now()
          if (policy === 'pinned') retired.push(owner)
          const lost = context.isContextLost()
          const detached = !owner.isConnected
          await new Promise<number>((resolve) => requestAnimationFrame(resolve))
          rows.push({
            i,
            values,
            opened: opened - before,
            closeMs: closed - opened,
            live,
            lost,
            detached,
            siblingLost: neighbor.isContextLost(),
            width: owner.width,
            height: owner.height,
          })
        }
        pixel.fill(0)
        if (!neighbor.isContextLost())
          neighbor.readPixels(0, 0, 1, 1, neighbor.RGBA, neighbor.UNSIGNED_BYTE, pixel)
        const final = neighbor.isContextLost() ? null : Array.from(pixel)
        const alive = retired.filter((n) => !n.getContext('webgl2')!.isContextLost()).length
        return { origin: performance.timeOrigin, first, final, retained: retired.length, alive, rows }
      }, policy)
      return {
        api: 'webgl2',
        trial,
        session: randomUUID(),
        policy,
        build,
        browser: browser.version(),
        warnings,
        ...result,
      }
    }),
  {
    gpu: 'profile',
    viewport: { width: 1920, height: 1080 },
    allow: pressure,
    plugins: [
      {
        name: 'viewer-owners',
        setup(builder) {
          builder.onLoad({ filter: /viewer\.css$/ }, ({ path }) => ({
            loader: 'js',
            contents:
              'const css=document.createElement("style");css.textContent=' +
              JSON.stringify(readFileSync(path, 'utf8')) +
              ';document.head.append(css)',
          }))
          builder.onEnd((result) => {
            if (result.outputFiles?.length) build = sha(result.outputFiles[0].contents)
          })
        },
      },
    ],
  },
)
console.log(JSON.stringify(data))
